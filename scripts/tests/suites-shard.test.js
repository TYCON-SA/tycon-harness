'use strict';

/**
 * suites-shard.test.js — el reparto de las suites del nocturno en trabajos paralelos.
 *
 * Las suites del nocturno, una detrás de otra en un solo carril, no entran en el tope del job.
 * `scripts/ci/suites-shard.js` las reparte en N trabajos por peso.
 *
 * Lo que no puede pasar, y es lo que se mide acá:
 *   · que una suite quede fuera de todos los trabajos, o en dos (la unión es EXACTAMENTE la lista);
 *   · que una suite nueva, sin peso medido, no entre;
 *   · que un pedido mal hecho imprima una lista vacía y se lea como «no hay suites» (sale 2, sin lista);
 *   · que las suites de un trabajo que no terminó se den por verdes o desaparezcan del reporte.
 *
 * Sin bash, sin red y sin agent-skills: todo corre sobre listas de laboratorio y carpetas temporales.
 * Lo que mira el YAML del nocturno (pipelines/, que no sale en la copia pública) vive aparte, en
 * scripts/tests/nightly-suites-shards.test.js.
 *
 * Correr: node --test scripts/tests/suites-shard.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.resolve(__dirname, '..', 'ci', 'suites-shard.js');
const REAL_SUITES = path.resolve(__dirname, 'suites.json');
const REAL_WEIGHTS = path.resolve(__dirname, '..', 'ci', 'suites-weights.json');

const LAB_SUITES = {
  diarias: [
    { raiz: 'arnes', ruta: 'tests/a-slow.test.sh', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/b-fast.test.js', requiere: [] },
    { raiz: 'agent-skills', ruta: 'tycon-pipeline/scripts/tests/c-skill.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/d-medium.test.sh', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/e-fast.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/f-new-without-weight.test.js', requiere: [] },
  ],
  semanales: [{ raiz: 'arnes', ruta: 'tests/g-weekly.test.sh', requiere: [] }],
};
const LAB_WEIGHTS = {
  default: 3,
  weights: { 'a-slow.test.sh': 100, 'd-medium.test.sh': 40, 'g-weekly.test.sh': 30, 'c-skill.test.js': 20 },
};
const ALL = ['a-slow.test.sh', 'b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'e-fast.test.js', 'f-new-without-weight.test.js', 'g-weekly.test.sh'];

const labs = [];
test.after(() => { for (const d of labs) fs.rmSync(d, { recursive: true, force: true }); });

/** Una carpeta con la lista y los pesos de laboratorio (o los que se le pasen, ya como texto). */
function lab({ suites = LAB_SUITES, weights = LAB_WEIGHTS } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-shard-'));
  labs.push(dir);
  if (suites !== null) fs.writeFileSync(path.join(dir, 'suites.json'), typeof suites === 'string' ? suites : JSON.stringify(suites));
  if (weights !== null) fs.writeFileSync(path.join(dir, 'weights.json'), typeof weights === 'string' ? weights : JSON.stringify(weights));
  return dir;
}
function run(args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split('\n').filter(Boolean) };
}
function list(dir, shard, of, extra = []) {
  return run(['list', '--shard', String(shard), '--of', String(of), '--skills', '/S/skills', '--scripts', '/R/scripts',
    '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), ...extra]);
}
/** La lista entera, en el orden de suites.json, como la armaría un `node -e` en el YAML sin repartir: sirve de referencia. */
function legacyList(suites, skills, scripts) {
  return [...suites.diarias, ...(suites.semanales || [])].map((x) => `${x.raiz === 'agent-skills' ? skills : scripts}/${x.ruta}`);
}

// ── el reparto ───────────────────────────────────────────────────────────────────────────────────────────────────
test('SuitesShard_OneShard_PrintsTheWholeListAsTheNightlyDidBefore', () => {
  const r = list(lab(), 1, 1);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.lines, legacyList(LAB_SUITES, '/S/skills', '/R/scripts'),
    'con un solo trabajo sale la misma lista, con las mismas rutas y en el mismo orden que armaba el YAML');
});

test('SuitesShard_AnyNumberOfShards_UnionIsExactlyTheListAndNoSuiteRunsTwice', () => {
  const dir = lab();
  const whole = legacyList(LAB_SUITES, '/S/skills', '/R/scripts');
  for (const of of [1, 2, 3, 4, 7]) {
    const seen = [];
    for (let i = 1; i <= of; i += 1) {
      const r = list(dir, i, of);
      assert.strictEqual(r.code, 0, `trabajo ${i} de ${of}: ${r.err}`);
      assert.ok(r.lines.length > 0, `trabajo ${i} de ${of}: ningún trabajo queda vacío`);
      seen.push(...r.lines);
    }
    assert.strictEqual(new Set(seen).size, seen.length, `con ${of} trabajos una suite quedó en dos: ${seen.join(' ')}`);
    assert.deepStrictEqual([...seen].sort(), [...whole].sort(), `con ${of} trabajos la unión no es la lista completa`);
  }
});

test('SuitesShard_ByWeight_HeaviestGoesAloneAndTheRestFillTheLightestShard', () => {
  // Pesos: a=100, d=40, g=30, c=20 y b, e, f = 3 (por defecto). Orden: a, d, g, c, b, e, f.
  //   a → 1 (100) · d → 2 (40) · g → 2 (70) · c → 2 (90) · b → 2 (93) · e → 2 (96) · f → 2 (99)
  const dir = lab();
  const names = (r) => r.lines.map((l) => path.basename(l));
  assert.deepStrictEqual(names(list(dir, 1, 2)), ['a-slow.test.sh']);
  assert.deepStrictEqual(names(list(dir, 2, 2)),
    ['b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'e-fast.test.js', 'f-new-without-weight.test.js', 'g-weekly.test.sh'],
    'cada trabajo conserva el orden de suites.json');
});

test('SuitesShard_SameInput_SameOutput_WhateverTheOrderOfTheWeightsFile', () => {
  const a = lab();
  const reversed = { default: 3, weights: Object.fromEntries(Object.entries(LAB_WEIGHTS.weights).reverse()) };
  const b = lab({ weights: reversed });
  for (let i = 1; i <= 3; i += 1) {
    const first = list(a, i, 3);
    assert.deepStrictEqual(list(a, i, 3).lines, first.lines, 'dos ejecuciones iguales dan lo mismo');
    assert.deepStrictEqual(list(b, i, 3).lines, first.lines, 'el orden de las claves del archivo de pesos no cambia el reparto');
  }
});

test('SuitesShard_TiedWeights_AreOrderedByName', () => {
  // Cuatro suites sin peso (3 s cada una) en dos trabajos: por nombre, alternadas.
  const suites = { diarias: ['z', 'y', 'x', 'w'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.js`, requiere: [] })), semanales: [] };
  const dir = lab({ suites, weights: { default: 3, weights: {} } });
  const names = (r) => r.lines.map((l) => path.basename(l));
  assert.deepStrictEqual(names(list(dir, 1, 2)), ['y.test.js', 'w.test.js'], 'w y luego y van al 1 (se imprimen en el orden de suites.json)');
  assert.deepStrictEqual(names(list(dir, 2, 2)), ['z.test.js', 'x.test.js']);
});

test('SuitesShard_NewSuiteWithoutWeight_StillRuns', () => {
  const dir = lab();
  const seen = [1, 2, 3].flatMap((i) => list(dir, i, 3).lines);
  assert.ok(seen.includes('/R/scripts/tests/f-new-without-weight.test.js'), 'una suite sin peso medido entra con el peso por defecto');
});

test('SuitesShard_Paths_SkillsRootForAgentSkillsAndScriptsRootForTheRest', () => {
  const seen = list(lab(), 1, 1).lines;
  assert.ok(seen.includes('/S/skills/tycon-pipeline/scripts/tests/c-skill.test.js'));
  assert.ok(seen.includes('/R/scripts/tests/a-slow.test.sh'));
});

test('SuitesShard_DefaultSuitesFile_IsTheOneUnderTheScriptsRoot', () => {
  // Sin --suites, la lista es la del arnés cuya raíz de scripts se nombra: <scripts>/tests/suites.json.
  const dir = lab({ suites: null });
  fs.mkdirSync(path.join(dir, 'scripts', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'tests', 'suites.json'), JSON.stringify(LAB_SUITES));
  const scripts = path.join(dir, 'scripts');
  const r = run(['list', '--shard', '1', '--of', '1', '--skills', '/S/skills', '--scripts', scripts, '--weights', path.join(dir, 'weights.json')]);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.lines, legacyList(LAB_SUITES, '/S/skills', scripts));
});

// ── lo que se niega: sale 2, dice por qué y NO imprime lista ─────────────────────────────────────────────────────
function refuses(r, pattern, what) {
  assert.strictEqual(r.code, 2, `${what}: tenía que salir 2 (salió ${r.code})\n${r.out}\n${r.err}`);
  assert.strictEqual(r.out, '', `${what}: no puede imprimir ninguna lista`);
  assert.match(r.err, pattern, `${what}: tiene que decir por qué`);
}

test('SuitesShard_ShardOutOfRange_Exits2WithoutAList', () => {
  const dir = lab();
  refuses(list(dir, 0, 3), /--shard/, 'trabajo 0');
  refuses(list(dir, 4, 3), /--shard/, 'trabajo 4 de 3');
  refuses(list(dir, -1, 3), /--shard/, 'trabajo negativo');
  refuses(list(dir, '1.5', 3), /--shard/, 'trabajo con decimales');
  refuses(list(dir, 'uno', 3), /--shard/, 'trabajo que no es un número');
  refuses(run(['list', '--of', '3', '--skills', '/S', '--scripts', '/R', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]),
    /--shard/, 'sin --shard');
});

test('SuitesShard_InvalidOf_Exits2WithoutAList', () => {
  const dir = lab();
  refuses(list(dir, 1, 0), /--of/, '0 trabajos');
  refuses(list(dir, 1, 'tres'), /--of/, 'un --of que no es un número');
  refuses(list(dir, 1, '2x'), /--of/, 'un --of con letras');
  refuses(list(dir, 1, 8), /--of/, 'más trabajos que suites (alguno quedaría vacío)');
  refuses(run(['list', '--shard', '1', '--skills', '/S', '--scripts', '/R', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]),
    /--of/, 'sin --of');
});

test('SuitesShard_UnreadableSuitesFile_Exits2WithoutAList', () => {
  refuses(list(lab({ suites: null }), 1, 3), /suites\.json/, 'sin suites.json');
  refuses(list(lab({ suites: '{ esto no es json' }), 1, 3), /suites\.json/, 'suites.json roto');
  refuses(list(lab({ suites: { semanales: [] } }), 1, 3), /diarias/, 'suites.json sin «diarias»');
  refuses(list(lab({ suites: { diarias: [], semanales: [] } }), 1, 1), /ninguna suite/, 'suites.json vacío');
  refuses(list(lab({ suites: { diarias: [{ raiz: 'arnes', requiere: [] }] } }), 1, 1), /ruta/, 'una entrada sin ruta');
  const twice = { diarias: [{ raiz: 'arnes', ruta: 'tests/x.test.js' }, { raiz: 'agent-skills', ruta: 'otra/x.test.js' }] };
  refuses(list(lab({ suites: twice }), 1, 1), /x\.test\.js/, 'dos suites con el mismo nombre (el reporte las confundiría)');
});

test('SuitesShard_BrokenWeightsFile_Exits2WithoutAList', () => {
  refuses(list(lab({ weights: null }), 1, 3), /peso/, 'sin archivo de pesos');
  refuses(list(lab({ weights: '{ roto' }), 1, 3), /peso/, 'archivo de pesos roto');
  refuses(list(lab({ weights: { weights: {} } }), 1, 3), /default/, 'sin peso por defecto');
  refuses(list(lab({ weights: { default: 0, weights: {} } }), 1, 3), /default/, 'peso por defecto en 0');
  refuses(list(lab({ weights: { default: 3, weights: { 'a-slow.test.sh': -5 } } }), 1, 3), /a-slow\.test\.sh/, 'un peso negativo');
  refuses(list(lab({ weights: { default: 3, weights: { 'a-slow.test.sh': 'mucho' } } }), 1, 3), /a-slow\.test\.sh/, 'un peso que no es un número');
});

test('SuitesShard_MissingRootsOrUnknownCommand_Exits2', () => {
  const dir = lab();
  const base = ['--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')];
  refuses(run(['list', '--shard', '1', '--of', '1', '--scripts', '/R', ...base]), /--skills/, 'sin --skills');
  refuses(run(['list', '--shard', '1', '--of', '1', '--skills', '/S', ...base]), /--scripts/, 'sin --scripts');
  refuses(run(['repartir', '--of', '2', ...base]), /uso/i, 'un subcomando que no existe');
  refuses(run([]), /uso/i, 'sin subcomando');
});

// ── plan: para leer a mano ───────────────────────────────────────────────────────────────────────────────────────
test('SuitesShard_Plan_SaysHowManySuitesAndSecondsEachShardCarries', () => {
  const dir = lab();
  const r = run(['plan', '--of', '2', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.lines[0], /trabajo 1 de 2: +1 suite\(s\) · ~100 s/);
  assert.match(r.lines[1], /trabajo 2 de 2: +6 suite\(s\) · ~99 s/);
  assert.match(r.out, /7 suite\(s\).*~199 s/, 'el total');
  assert.match(r.out, /3 sin peso medido/, 'cuántas van con el peso por defecto');
  refuses(run(['plan', '--of', '0', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]), /--of/, 'plan con 0 trabajos');
});

// ── --only: el control de cada cambio reparte sólo las suites que de verdad corren ─────────────────────────────────
// En la validación de los pedidos de merge (pipelines/azure-pipelines-maintainers-pr.yml) algunas suites no corren si el cambio no
// toca lo que miden (scripts/ci/suites-for-change.js). Si el reparto se hiciera sobre la lista entera, la copia pública
// —la más pesada, casi siempre salteada— quedaría sola en un trabajo y el otro se llevaría todo lo demás.
function onlyFile(dir, lines) {
  const f = path.join(dir, 'only.txt');
  fs.writeFileSync(f, lines.map((l) => `${l}\n`).join(''));
  return f;
}

test('SuitesShard_Only_PartitionsJustTheSuitesThatRunAndTheUnionIsExactlyThem', () => {
  const dir = lab();
  // Las líneas pueden ser rutas (como las que escribe suites-for-change.js) o nombres pelados.
  const only = onlyFile(dir, ['/R/scripts/tests/b-fast.test.js', 'c-skill.test.js', '/R/scripts/tests/d-medium.test.sh', 'g-weekly.test.sh']);
  const seen = [];
  for (const i of [1, 2]) {
    const r = list(dir, i, 2, ['--only', only]);
    assert.strictEqual(r.code, 0, r.err);
    seen.push(...r.lines.map((l) => path.basename(l)));
  }
  assert.deepStrictEqual([...seen].sort(), ['b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'g-weekly.test.sh'],
    'la unión de los trabajos es exactamente lo que corre; a-slow (la más pesada) no le quita un trabajo a nadie');
  // d-medium (40) al 1, g-weekly (30) y c-skill (20) al 2, b-fast (3) al más liviano: el 1 (40 contra 50).
  assert.deepStrictEqual(expected(dir, 1, 2, ['--only', only]), ['b-fast.test.js', 'd-medium.test.sh'], 'el reparto se hace con los pesos de las que corren');
  const plan = run(['plan', '--of', '2', '--only', only, '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]);
  assert.strictEqual(plan.code, 0, plan.err);
  assert.match(plan.out, /total: 4 suite\(s\) · ~93 s/, 'plan mide lo mismo que se va a correr');
});

test('SuitesShard_Only_UnknownEmptyOrUnreadable_Exits2WithoutAList', () => {
  const dir = lab();
  refuses(list(dir, 1, 2, ['--only', onlyFile(dir, ['b-fast.test.js', 'no-existe.test.sh'])]), /no-existe\.test\.sh/, 'una suite que no está en suites.json');
  refuses(list(dir, 1, 2, ['--only', onlyFile(dir, [])]), /--only/, 'una lista vacía (sería «no hay suites»)');
  refuses(list(dir, 1, 2, ['--only', path.join(dir, 'no-existe.txt')]), /--only/, 'una lista que no se deja leer');
  refuses(list(dir, 1, 2, ['--only']), /--only/, '--only sin archivo');
  refuses(list(dir, 1, 3, ['--only', onlyFile(dir, ['b-fast.test.js', 'c-skill.test.js'])]), /--of/, 'más trabajos que suites que corren');
});

test('SuitesShard_Merge_WithOnly_ExpectsTheSamePartition', () => {
  const dir = lab();
  const only = onlyFile(dir, ['b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'g-weekly.test.sh']);
  artifact(dir, 1, 2, { only: ['--only', only] });
  artifact(dir, 2, 2, { only: ['--only', only] });
  const m = merge(dir, 2, ['--only', only]);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual([...m.ran].sort(), ['b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'g-weekly.test.sh']);
  assert.deepStrictEqual(m.failures, [], 'las que no corren por el cambio no son fallas ni no medidas: no estaban en la lista');
  assert.doesNotMatch(m.out, /task\.logissue/);
});

// ── la lista y los pesos de verdad ───────────────────────────────────────────────────────────────────────────────
test('SuitesShard_RealList_UnionIsExactlyTheListForTwoToFiveShards', () => {
  const suites = JSON.parse(fs.readFileSync(REAL_SUITES, 'utf8'));
  const whole = legacyList(suites, '/S/skills', '/R/scripts');
  for (const of of [2, 3, 4, 5]) {
    const seen = [];
    for (let i = 1; i <= of; i += 1) {
      const r = run(['list', '--shard', String(i), '--of', String(of), '--skills', '/S/skills', '--scripts', '/R/scripts', '--suites', REAL_SUITES]);
      assert.strictEqual(r.code, 0, `trabajo ${i} de ${of}: ${r.err}`);
      seen.push(...r.lines);
    }
    assert.strictEqual(new Set(seen).size, seen.length, `con ${of} trabajos una suite quedó en dos`);
    assert.deepStrictEqual([...seen].sort(), [...whole].sort(), `con ${of} trabajos la unión no es la lista completa`);
  }
});

test('SuitesShard_RealWeights_AreReadableAndPositive', () => {
  const w = JSON.parse(fs.readFileSync(REAL_WEIGHTS, 'utf8'));
  assert.ok(Number.isFinite(w.default) && w.default > 0, 'el peso por defecto es un número mayor que 0');
  assert.ok(Object.keys(w.weights).length >= 6, 'trae al menos las suites más largas');
  for (const [name, seconds] of Object.entries(w.weights)) assert.ok(Number.isFinite(seconds) && seconds > 0, `${name}: ${seconds}`);
});

// ── el juego de pesos de la validación ─────────────────────────────────────────────────────────
// El nocturno y la validación de cada rama (la 170) no tardan lo mismo: clean-machine son minutos en el nocturno y ~3 s
// en la 170, y export-real ~391 s en la 170 contra los 1439 anotados. La 170 pide su juego con --weight-set pr.
test('SuitesWeights_PrSetHasMeasuredValues', () => {
  const pr = JSON.parse(fs.readFileSync(REAL_WEIGHTS, 'utf8')).pr;
  assert.ok(pr && typeof pr === 'object', 'suites-weights.json trae el juego `pr` de la validación');
  assert.ok(Array.isArray(pr.runs) && pr.runs.length > 0 && pr.runs.every((n) => Number.isInteger(n) && n > 0),
    `el juego cita las ejecuciones de la 170 de donde salen sus pesos: ${JSON.stringify(pr.runs)}`);
  assert.ok(Number.isFinite(pr.default) && pr.default > 0, 'el juego trae su peso por defecto');
  // (export-real, que pesa distinto en la validación y de noche, no está: la copia armada no existe;
  // que cada juego use sus pesos lo mide el caso de juguete de SuitesShard_PrWeightsOnlyInPr)
  for (const [name, seconds] of Object.entries(pr.weights)) assert.ok(Number.isFinite(seconds) && seconds > 0, `${name}: ${seconds}`);
});

test('SuitesShard_PrWeightsOnlyInPr', () => {
  // a-slow hace de clean-machine: 433 en el juego del nocturno, 5 en el de la 170. d-medium no está en el de la 170.
  const dir = lab({ weights: { ...LAB_WEIGHTS, weights: { ...LAB_WEIGHTS.weights, 'a-slow.test.sh': 433 },
    pr: { runs: [12181], default: 2, weights: { 'a-slow.test.sh': 5 } } } });
  const plan = (names, extra = []) => run(['plan', '--of', '1', '--only', onlyFile(dir, names),
    '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), ...extra]);
  const pr = ['--weight-set', 'pr'];
  const withPr = plan(['a-slow.test.sh'], pr);
  assert.strictEqual(withPr.code, 0, withPr.err);
  assert.match(withPr.out, /total: 1 suite\(s\) · ~5 s/, 'con el juego de la 170 pesa lo de la 170');
  assert.match(plan(['a-slow.test.sh']).out, /total: 1 suite\(s\) · ~433 s/, 'sin el parámetro, el juego del nocturno como siempre');
  assert.match(plan(['d-medium.test.sh'], pr).out, /total: 1 suite\(s\) · ~40 s/, 'la que el juego no trae toma el peso del nocturno');
  assert.match(plan(['b-fast.test.js'], pr).out, /total: 1 suite\(s\) · ~2 s/, 'sin peso en ninguno, el por defecto del juego pedido');

  // El reparto cambia con el juego, y list y merge lo tienen que pedir igual que plan.
  assert.deepStrictEqual(expected(dir, 1, 2), ['a-slow.test.sh'], 'con el del nocturno, a-slow va sola');
  assert.deepStrictEqual(expected(dir, 1, 2, pr), ['a-slow.test.sh', 'b-fast.test.js', 'd-medium.test.sh', 'e-fast.test.js', 'f-new-without-weight.test.js'],
    'con el de la 170: d (40) al 1, g (30) y c (20) al 2, a (5) y las de 2 s al más liviano');
  artifact(dir, 1, 2, { only: pr });
  artifact(dir, 2, 2, { only: pr });
  const same = merge(dir, 2, pr);
  assert.strictEqual(same.code, 0, same.err);
  assert.deepStrictEqual(same.failures, [], 'con el mismo juego, merge reconoce el reparto de los trabajos');

  refuses(plan(['a-slow.test.sh'], ['--weight-set', 'nocturno-viejo']), /nocturno-viejo/, 'un juego que no existe');
  refuses(plan(['a-slow.test.sh'], ['--weight-set']), /--weight-set/, '--weight-set sin nombre');
  const broken = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [1], default: 2, weights: { 'a-slow.test.sh': 'mucho' } } } });
  refuses(run(['plan', '--of', '1', '--suites', path.join(broken, 'suites.json'), '--weights', path.join(broken, 'weights.json'), ...pr]),
    /a-slow\.test\.sh/, 'un peso roto en el juego pedido');
  const noDefault = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [1], weights: {} } } });
  refuses(run(['plan', '--of', '1', '--suites', path.join(noDefault, 'suites.json'), '--weights', path.join(noDefault, 'weights.json'), ...pr]),
    /default/, 'un juego sin peso por defecto');
});

// ── cuántos trabajos ───────────────────────────────────────────────────────────────────────
test('SuitesShard_JobCountFromPlanWeight', () => {
  // El juego de la 170 trae cuánto peso entra en un trabajo. Con 60 s: 4 s → 1, 100 s → 2, 196 s → 4, que el máximo deja en 3.
  const dir = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [12181], default: 2, job_budget: 60, weights: {} } } });
  const jobs = (names, extra = []) => run(['jobs', '--max', '3', ...(names ? ['--only', onlyFile(dir, names)] : []), '--weight-set', 'pr',
    '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), ...extra]);
  const small = jobs(['b-fast.test.js', 'e-fast.test.js']);
  assert.strictEqual(small.code, 0, small.err);
  assert.deepStrictEqual(small.lines, ['1'], 'un plan chico pide un solo trabajo');
  assert.match(small.err, /1 trabajo\(s\) de un máximo de 3 · ~4 s de peso · 60 s por trabajo/, 'y dice por qué');
  assert.deepStrictEqual(jobs(['a-slow.test.sh']).lines, ['1'], 'una sola suite, un solo trabajo: no se puede partir');
  assert.deepStrictEqual(jobs(['a-slow.test.sh', 'b-fast.test.js']).lines, ['2'], 'un plan mediano, dos');
  assert.deepStrictEqual(jobs(null).lines, ['3'], 'uno grande, el máximo');
  assert.deepStrictEqual(jobs(['a-slow.test.sh', 'b-fast.test.js'], ['--budget', '500']).lines, ['1'], '--budget pisa el del juego');

  refuses(jobs(['a-slow.test.sh'], ['--budget', '0']), /--budget/, 'un presupuesto que no es un número mayor que 0');
  refuses(run(['jobs', '--max', 'x', '--weight-set', 'pr', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]),
    /--max/, 'un máximo que no es un entero mayor que 0');
  const noBudget = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [1], default: 2, weights: {} } } });
  refuses(run(['jobs', '--max', '2', '--weight-set', 'pr', '--suites', path.join(noBudget, 'suites.json'), '--weights', path.join(noBudget, 'weights.json')]),
    /job_budget/, 'un juego sin presupuesto: no se adivina');
  refuses(run(['jobs', '--max', '2', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]),
    /job_budget/, 'el juego del nocturno no trae presupuesto');

  // La matriz que lee Azure, y el número que cada paso saca de ella.
  const m = run(['matrix', '--of', '2']);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(JSON.parse(m.out), { shard_1: { SUITES_SHARD: '1', SUITES_OF: '2' }, shard_2: { SUITES_SHARD: '2', SUITES_OF: '2' } });
  assert.strictEqual(m.lines.length, 1, 'en una sola línea: es el valor de una variable');
  assert.deepStrictEqual(run(['of', '--matrix', m.out.trim()]).lines, ['2'], 'la vuelta da el mismo número');
  refuses(run(['matrix', '--of', '0']), /--of/, 'una matriz de 0 trabajos');
  for (const [broken, why] of [['', 'vacía'], ['{', 'que no es JSON'], ['{}', 'sin trabajos'],
    ['{"shard_1":{"SUITES_SHARD":"1","SUITES_OF":"2"}}', 'a la que le falta un trabajo'],
    ['{"shard_1":{"SUITES_SHARD":"1","SUITES_OF":"2"},"shard_2":{"SUITES_SHARD":"2","SUITES_OF":"3"}}', 'con dos cuentas distintas'],
    ['{"shard_1":{"SUITES_SHARD":"2","SUITES_OF":"2"},"shard_2":{"SUITES_SHARD":"1","SUITES_OF":"2"}}', 'con los números cruzados']]) {
    refuses(run(['of', '--matrix', broken]), /--matrix/, `una matriz ${why}`);
  }
});

test('SuitesShard_LongJobWhenThePlanDoesNotFit', () => {
  // Los trabajos no suben: el tiempo sí. Con `job_deadline` 80 (lo que entra en un trabajo de 40 min), los 196 s del plan
  // entero en 2 trabajos son 98 por trabajo: no entran, y va el trabajo largo. Lo que entra sigue en el de 40.
  const set = { runs: [12181], default: 2, job_budget: 60, job_deadline: 80, weights: {} };
  const dir = lab({ weights: { ...LAB_WEIGHTS, pr: set } });
  const long = (names, of, d = dir) => run(['long', '--of', String(of), ...(names ? ['--only', onlyFile(d, names)] : []), '--weight-set', 'pr',
    '--suites', path.join(d, 'suites.json'), '--weights', path.join(d, 'weights.json')]);
  const big = long(null, 2);
  assert.strictEqual(big.code, 0, big.err);
  assert.deepStrictEqual(big.lines, ['si'], 'el plan entero no entra en 2 trabajos de 40 min');
  assert.match(big.err, /suites: ~98 s de peso por trabajo y en uno de 40 min entran ~80: van los trabajos largos \(hacen falta ~49 min\)/, 'y dice por qué y cuánto');
  const fits = long(['a-slow.test.sh', 'b-fast.test.js'], 2);
  assert.deepStrictEqual(fits.lines, ['no'], 'lo que entra sigue con 40 min');
  assert.match(fits.err, /suites: ~51 s de peso por trabajo y en uno de 40 min entran ~80: los trabajos de siempre/);
  assert.deepStrictEqual(long(null, 3).lines, ['no'], 'con más trabajos, cada uno lleva menos');
  // hace falta más de lo que da el largo: igual va el largo, y lo dice
  const tiny = lab({ weights: { ...LAB_WEIGHTS, pr: { ...set, job_deadline: 20 } } });
  assert.match(long(null, 2, tiny).err, /hacen falta ~196 min: más que los 100 del trabajo largo, lo que no entre sale no medido/);

  refuses(long(null, 0), /--of/, 'una cuenta de 0 trabajos');
  const noDeadline = lab({ weights: { ...LAB_WEIGHTS, pr: { ...set, job_deadline: undefined } } });
  refuses(long(null, 2, noDeadline), /job_deadline/, 'sin lo que entra en 40 min: no se adivina');
  const brokenDeadline = lab({ weights: { ...LAB_WEIGHTS, pr: { ...set, job_deadline: 'mucho' } } });
  refuses(long(null, 2, brokenDeadline), /job_deadline/, 'un job_deadline roto frena');
});

// ── el tope de cada suite ───────────────────────────────────────────────────────────────────
test('SuitesShard_CapsFromWeightWithFloor', () => {
  // El tope es el doble del peso del juego pedido, con un piso. a-slow pesa 100 → 200; d-medium (sólo en el nocturno,
  // 40) → 80, que el piso deja en 90; b-fast (sin peso en ninguno, el default 2) → el piso.
  const dir = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [12181], default: 2, suite_cap: { factor: 2, floor: 90 }, weights: { 'a-slow.test.sh': 100 } } } });
  const caps = (names, extra = []) => run(['caps', '--only', onlyFile(dir, names), '--weight-set', 'pr',
    '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), ...extra]);
  const r = caps(['a-slow.test.sh', 'b-fast.test.js', 'd-medium.test.sh']);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.lines, ['a-slow.test.sh\t200', 'b-fast.test.js\t90', 'd-medium.test.sh\t90'],
    'una línea por suite de la lista, en el orden de suites.json: el nombre y su tope en segundos');
  const all = run(['caps', '--weight-set', 'pr', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]);
  assert.strictEqual(all.lines.length, ALL.length, 'sin --only, todas');

  // Sin regla no hay tope que adivinar: sale 2 y sin lista (quien llama corre sin tope y lo dice).
  const noRule = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [1], default: 2, weights: {} } } });
  refuses(run(['caps', '--weight-set', 'pr', '--suites', path.join(noRule, 'suites.json'), '--weights', path.join(noRule, 'weights.json')]),
    /suite_cap/, 'un juego sin suite_cap');
  refuses(run(['caps', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]),
    /suite_cap/, 'el juego del nocturno no trae tope');
  for (const [rule, why] of [[{ factor: 0, floor: 90 }, 'un factor de 0'], [{ factor: 2 }, 'sin piso'], [{ factor: 'x', floor: 9 }, 'un factor que no es número'], [[2, 90], 'una lista']]) {
    const broken = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [1], default: 2, suite_cap: rule, weights: {} } } });
    refuses(run(['caps', '--weight-set', 'pr', '--suites', path.join(broken, 'suites.json'), '--weights', path.join(broken, 'weights.json')]),
      /suite_cap/, why);
  }
  // Un suite_cap roto rompe el juego entero también para plan: es el mismo archivo y la misma lectura.
  const broken = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [1], default: 2, suite_cap: { factor: -1, floor: 9 }, weights: {} } } });
  refuses(run(['plan', '--of', '1', '--weight-set', 'pr', '--suites', path.join(broken, 'suites.json'), '--weights', path.join(broken, 'weights.json')]),
    /suite_cap/, 'plan con un suite_cap roto');
});

/** Lo que pesa una suite de consola partida: la suma de sus partes, que tienen que estar todas (las declara el archivo). */
function partsWeight(weights, suite) {
  const declared = fs.readFileSync(path.join(__dirname, `${suite}.test.sh`), 'utf8').match(/^suite_parts (\d+)$/m);
  assert.ok(declared, `${suite} no declara sus partes`);
  const each = Array.from({ length: Number(declared[1]) }, (_, i) => weights[`${suite}.p${i + 1}.test.sh`]);
  assert.ok(each.every((w) => typeof w === 'number' && w > 0), `${suite}: una parte sin peso (${each.join(', ')})`);
  return each.reduce((a, b) => a + b, 0);
}

test('SuitesWeights_NightlySetMeasuredAndCapped', () => {
  // El tope por suite rige también en el nocturno. Sus pesos son lo medido (harness-update tarda ~350 s: con un peso
  // viejo de 96 s, su tope la cortaría todas las noches). Los topes propios del nocturno son estos dos y ninguno más
  // (T-2701): el de una suite cuyas noches sin medir cuentan 1 s para la mediana, y el de una que tarda 826 s en Azure.
  const real = JSON.parse(fs.readFileSync(REAL_WEIGHTS, 'utf8'));
  // Con su regla de los tiempos medidos: el nocturno baja lo que midieron sus últimas noches.
  assert.deepStrictEqual(real.suite_cap, { factor: 2, floor: 180, measured: { runs: 5, scan: 14, last: 5, min: 3, max: 1500 },
    per_suite: { 'modes-launch-update.test.sh': 900, 'signature-model.test.sh': 1653 } });
  assert.strictEqual(real.job_warn_minutes, 50, 'el umbral del trabajo más cargado: 10 min de margen al tope de 60 de Azure');
  assert.ok(typeof real.__job_warn_minutes === 'string' && /16213/.test(real.__job_warn_minutes), 'el umbral dice de qué medición sale');
  assert.ok(typeof real.__suite_cap_measured === 'string' && real.__suite_cap_measured.length > 0, 'la regla medida del nocturno dice por qué');
  assert.deepStrictEqual(real.runs, [14049, 14101, 14135, 14281], 'el nocturno cita los bancos de donde salen sus pesos');
  const hu = partsWeight(real.weights, 'harness-update');
  assert.ok(hu >= 300 && hu <= 1200, `harness-update pesa, entre sus partes, lo medido en el nocturno (~350 s): ${hu}`);

  // `caps` sin juego: el tope del nocturno. per_suite manda sobre el doble del peso.
  const dir = lab({ weights: { ...LAB_WEIGHTS, suite_cap: { factor: 2, floor: 90, per_suite: { 'a-slow.test.sh': 1000 } } } });
  const caps = run(['caps', '--only', onlyFile(dir, ['a-slow.test.sh', 'd-medium.test.sh', 'b-fast.test.js']),
    '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]);
  assert.strictEqual(caps.code, 0, caps.err);
  assert.deepStrictEqual(caps.lines, ['a-slow.test.sh\t1000', 'b-fast.test.js\t90', 'd-medium.test.sh\t90'],
    'a-slow (100 s) lleva su tope propio; d-medium (40 s) y b-fast, el piso');
  // El juego de la 170 tiene su propia regla: no hereda el per_suite del nocturno.
  const both = lab({ weights: { ...LAB_WEIGHTS, suite_cap: { factor: 2, floor: 90, per_suite: { 'a-slow.test.sh': 1000 } },
    pr: { runs: [1], default: 2, suite_cap: { factor: 3, floor: 10 }, weights: {} } } });
  assert.deepStrictEqual(run(['caps', '--only', onlyFile(both, ['a-slow.test.sh']), '--weight-set', 'pr',
    '--suites', path.join(both, 'suites.json'), '--weights', path.join(both, 'weights.json')]).lines, ['a-slow.test.sh\t300']);
  for (const [perSuite, why] of [[[1000], 'una lista'], [{ 'a-slow.test.sh': 0 }, 'un tope de 0'], [{ 'a-slow.test.sh': 'mucho' }, 'un tope que no es número']]) {
    const broken = lab({ weights: { ...LAB_WEIGHTS, suite_cap: { factor: 2, floor: 90, per_suite: perSuite } } });
    refuses(run(['caps', '--suites', path.join(broken, 'suites.json'), '--weights', path.join(broken, 'weights.json')]), /per_suite/, why);
  }
  // un tope propio para una suite que no está en suites.json —un renombre, un error de tipeo— frena:
  // si no, la suite de verdad vuelve en silencio al doble de su peso. También con --only, aunque esa suite no esté en
  // la lista del trabajo.
  const stale = lab({ weights: { ...LAB_WEIGHTS, suite_cap: { factor: 2, floor: 90, per_suite: { 'a-slow-renombrada.test.sh': 1000 } } } });
  refuses(run(['caps', '--suites', path.join(stale, 'suites.json'), '--weights', path.join(stale, 'weights.json')]),
    /a-slow-renombrada\.test\.sh/, 'un tope propio de una suite que no existe');
  refuses(run(['caps', '--only', onlyFile(stale, ['b-fast.test.js']), '--suites', path.join(stale, 'suites.json'), '--weights', path.join(stale, 'weights.json')]),
    /a-slow-renombrada\.test\.sh/, 'con --only, igual');
});

test('SuitesWeights_PrSetHasTheConfirmedSuiteCap', () => {
  const pr = JSON.parse(fs.readFileSync(REAL_WEIGHTS, 'utf8')).pr;
  const { per_suite: own, measured, ...rule } = pr.suite_cap;
  assert.deepStrictEqual(rule, { factor: 2, floor: 180 }, 'la regla que confirmó el dueño: el doble del peso, con piso de 3 min');
  // Los topes medidos: la mediana de las 5 primeras pasadas más nuevas de cada suite en Azure, de hasta 10 corridas que
  // publicaron tiempos entre las 60 últimas (con 30, una validación completa casi nunca juntaba sus 3 pasadas y
  // repartía por peso: fila 111); con menos de 3 mediciones, el peso. El techo, 1110 s: lo más que deja reintentar con
  // el doble dentro de un trabajo de 40 min ((2400 − 180) / 2).
  assert.deepStrictEqual(measured, { runs: 10, scan: 60, last: 5, min: 3, max: 1110 });
  // Los únicos topes propios de la validación son cuatro, de suites que corren solas: con el tope de la regla, la suma no
  // entra en los 40 min de su trabajo (pr-suites-shards, T48). Dos tardan ahí 1 y 3 s (el piso les daba 180); las dos
  // partes del laboratorio de Windows, hasta 582 s (el doble de su peso les daba 1160 y 1200). Un tope propio más es una
  // decisión aparte, no un atajo para que una suite lenta deje de cortarse.
  assert.deepStrictEqual(own, { 'clean-machine.test.sh': 60, 'instinct-executor.test.sh': 60,
    'windows-guided-lab.p1.test.js': 840, 'windows-guided-lab.p2.test.js': 840 });
  // Con pesos bajos (161 y 95 s), el tope cortaría sanas a harness-update y harness-doctor, que en el nocturno tardan
  // ~870 y ~275 s. Su tope tiene que pasar lo que tardan.
  const hu = partsWeight(pr.weights, 'harness-update');
  assert.ok(hu * pr.suite_cap.factor > 1373, `harness-update, entre sus partes: ${hu}`);
  assert.ok(pr.weights['harness-doctor.test.sh'] * pr.suite_cap.factor > 416, `harness-doctor: ${pr.weights['harness-doctor.test.sh']}`);
});

// ── los topes medidos (`caps --measured`) ───────────────────────────────────────────────────────────────────────
const MEASURED_RULE = { runs: 10, scan: 30, last: 5, min: 3, max: 1110 };
const measuredLab = (capExtra = {}) => lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [1], default: 2,
  suite_cap: { factor: 2, floor: 180, measured: MEASURED_RULE, ...capExtra }, weights: { 'a-slow.test.sh': 151 } } } });
/**
 * Una carpeta de tiempos bajados: `files` es una lista de archivos, cada uno una lista de corridas; cada corrida es
 * [hora, { nombre: [ms, exit] }, origen?]. Escribe cada archivo como `suite-times.jsonl`, uno debajo del otro.
 */
function timesDir(dir, files, extraLines = {}) {
  const out = path.join(dir, 'times');
  files.forEach((runs, i) => {
    const d = path.join(out, `run-${i}`);
    fs.mkdirSync(d, { recursive: true });
    const lines = runs.map(([ts, suites, origen = 'ci-azure']) => JSON.stringify({ v: 1, ts, origen, repo: 'r', workers: 2, nucleos: 2, carga: 1, wall_ms: 1,
      suites: Object.entries(suites).map(([name, [seconds, exit = 0]]) => ({ s: `tests/${name}`, ms: seconds * 1000, exit })) }));
    fs.writeFileSync(path.join(d, 'suite-times.jsonl'), `${[...lines, ...(extraLines[i] || [])].join('\n')}\n`);
  });
  return out;
}
const capsMeasured = (dir, times, names) => run(['caps', '--only', onlyFile(dir, names), '--weight-set', 'pr', '--measured', times,
  '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')]);
const at = (day) => `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`;

test('T1 Caps_Measured_MedianOfLastFiveTimesFactor — la mediana de las 5 pasadas más nuevas, por el factor', () => {
  const dir = measuredLab();
  // 7 mediciones en 3 archivos, desordenadas: las 2 más viejas (10 y 20 s) bajarían la mediana a 301 si contaran.
  const times = timesDir(dir, [
    [[at(9), { 'a-slow.test.sh': [303] }], [at(1), { 'a-slow.test.sh': [10] }]],
    [[at(5), { 'a-slow.test.sh': [301] }], [at(2), { 'a-slow.test.sh': [20] }], [at(7), { 'a-slow.test.sh': [290] }]],
    [[at(8), { 'a-slow.test.sh': [303] }], [at(6), { 'a-slow.test.sh': [310] }]],
  ]);
  const r = capsMeasured(dir, times, ['a-slow.test.sh']);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.lines, ['a-slow.test.sh\t606\tmedido:5'], 'mediana de 301, 303, 303, 290 y 310 = 303; por 2 = 606');
  assert.match(r.err, /topes: 1 medido\(s\) \(de 7 registro\(s\) de Azure\), 0 por peso, 0 propio\(s\); 0 renglones ilegibles/);
  // con 3 o 4 mediciones, la mediana de las que hay (de 4: el promedio de las dos del medio, redondeado arriba)
  const four = timesDir(measuredLab(), [[[at(1), { 'a-slow.test.sh': [200] }], [at(2), { 'a-slow.test.sh': [201] }], [at(3), { 'a-slow.test.sh': [300] }], [at(4), { 'a-slow.test.sh': [400] }]]]);
  assert.deepStrictEqual(capsMeasured(dir, four, ['a-slow.test.sh']).lines, ['a-slow.test.sh\t501\tmedido:4']);
});

test('T2 Caps_Measured_CutCountsWithItsTime — la pasada cortada por su tope cuenta con lo que tardó hasta el corte', () => {
  const dir = measuredLab();
  const times = timesDir(dir, [[
    [at(1), { 'a-slow.test.sh': [181, 124] }], [at(2), { 'a-slow.test.sh': [181, 124] }], [at(3), { 'a-slow.test.sh': [181, 124] }],
    [at(4), { 'a-slow.test.sh': [209] }], [at(5), { 'a-slow.test.sh': [209] }],
  ]]);
  const r = capsMeasured(dir, times, ['a-slow.test.sh']);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.lines, ['a-slow.test.sh\t362\tmedido:5'], '2 × 181: el tope sube solo hasta que la suite entra');
});

test('T3 Caps_Measured_PerSuiteWins — el tope propio gana aunque haya mediciones', () => {
  const dir = measuredLab({ per_suite: { 'b-fast.test.js': 60 } });
  const times = timesDir(dir, [[1, 2, 3, 4, 5].map((d) => [at(d), { 'b-fast.test.js': [3] }])]);
  const r = capsMeasured(dir, times, ['b-fast.test.js']);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.lines, ['b-fast.test.js\t60\tpropio']);
  assert.match(r.err, /0 medido\(s\) .*0 por peso, 1 propio\(s\)/);
});

test('T4 Caps_Measured_FewerThanThree_UsesWeight — con menos de 3 mediciones, el tope de siempre', () => {
  const dir = measuredLab();
  const times = timesDir(dir, [[[at(1), { 'a-slow.test.sh': [900] }], [at(2), { 'a-slow.test.sh': [900] }]]]);
  const r = capsMeasured(dir, times, ['a-slow.test.sh', 'b-fast.test.js']);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.lines, ['a-slow.test.sh\t302\tpeso', 'b-fast.test.js\t180\tpeso'],
    'a-slow: 2 × 151; b-fast, sin mediciones (nueva o renombrada): el piso');
});

test('T5 Caps_Measured_FloorStays — una suite rápida no baja del piso', () => {
  const dir = measuredLab();
  const times = timesDir(dir, [[1, 2, 3, 4, 5].map((d) => [at(d), { 'b-fast.test.js': [20] }])]);
  assert.deepStrictEqual(capsMeasured(dir, times, ['b-fast.test.js']).lines, ['b-fast.test.js\t180\tmedido:5']);
});

test('T18 Caps_Measured_CeilingStops — una suite colgada no duplica su tope en cada corrida', () => {
  const dir = measuredLab();
  const times = timesDir(dir, [[1, 2, 3, 4, 5].map((d) => [at(d), { 'a-slow.test.sh': [900, 124] }])]);
  assert.deepStrictEqual(capsMeasured(dir, times, ['a-slow.test.sh']).lines, ['a-slow.test.sh\t1110\tmedido:5']);
});

test('T6 Caps_Measured_IgnoresOtherOriginsAndBadLines — otro origen y un renglón roto no cuentan, y se dicen', () => {
  const dir = measuredLab();
  const times = timesDir(dir, [[
    ...[1, 2, 3].map((d) => [at(d), { 'a-slow.test.sh': [400] }]),
    ...[4, 5, 6].map((d) => [at(d), { 'a-slow.test.sh': [10] }, 'portable']),
  ]], { 0: ['{"v":1,"ts":"2026-11-07T10:00:00.000Z","suites":'] });
  const r = capsMeasured(dir, times, ['a-slow.test.sh']);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.lines, ['a-slow.test.sh\t800\tmedido:3'], 'las tres de la Mac (10 s) no bajan el tope del agente');
  assert.match(r.err, /1 renglón ilegible/);
  assert.match(r.err, /3 de otro origen/);
});

test('T7 Caps_WithoutMeasured_SameBytesAsBefore — sin --measured, la salida de siempre, en dos columnas', () => {
  // La salida de antes, escrita a mano: el banco nocturno la usa y no cambia.
  const plain = lab({ weights: { ...LAB_WEIGHTS, suite_cap: { factor: 2, floor: 90 }, pr: { runs: [1], default: 2, suite_cap: { factor: 2, floor: 180 }, weights: { 'a-slow.test.sh': 151 } } } });
  const withRule = lab({ weights: { ...LAB_WEIGHTS, suite_cap: { factor: 2, floor: 90 }, pr: { runs: [1], default: 2, suite_cap: { factor: 2, floor: 180, measured: MEASURED_RULE }, weights: { 'a-slow.test.sh': 151 } } } });
  const BEFORE_PR = 'a-slow.test.sh\t302\nb-fast.test.js\t180\nc-skill.test.js\t180\nd-medium.test.sh\t180\ne-fast.test.js\t180\nf-new-without-weight.test.js\t180\ng-weekly.test.sh\t180\n';
  const BEFORE_NIGHTLY = 'a-slow.test.sh\t200\nb-fast.test.js\t90\nc-skill.test.js\t90\nd-medium.test.sh\t90\ne-fast.test.js\t90\nf-new-without-weight.test.js\t90\ng-weekly.test.sh\t90\n';
  for (const dir of [plain, withRule]) {
    const files = ['--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')];
    const pr = run(['caps', '--weight-set', 'pr', ...files]);
    const nightly = run(['caps', ...files]);
    assert.strictEqual(pr.code, 0, pr.err);
    assert.strictEqual(pr.out, BEFORE_PR, 'el juego pr, byte por byte');
    assert.strictEqual(nightly.out, BEFORE_NIGHTLY, 'el del nocturno, byte por byte');
    assert.strictEqual(pr.err, '', 'sin --measured no dice nada de los topes medidos');
  }
});

test('Caps_Measured_Refusals — lo que se niega con --measured: sale 2, sin lista', () => {
  const dir = measuredLab();
  const files = ['--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')];
  refuses(run(['caps', '--weight-set', 'pr', '--measured', ...files]), /--measured/, '--measured sin carpeta');
  refuses(run(['caps', '--weight-set', 'pr', '--measured', path.join(dir, 'no-existe'), ...files]), /--measured/, 'una carpeta que no existe');
  const noRule = lab({ weights: { ...LAB_WEIGHTS, pr: { runs: [1], default: 2, suite_cap: { factor: 2, floor: 180 }, weights: {} } } });
  refuses(run(['caps', '--weight-set', 'pr', '--measured', timesDir(noRule, [[]]), '--suites', path.join(noRule, 'suites.json'), '--weights', path.join(noRule, 'weights.json')]),
    /suite_cap\.measured/, 'un juego sin la regla de los topes medidos');
  for (const [rule, why] of [[{ ...MEASURED_RULE, last: 0 }, 'last en 0'], [{ ...MEASURED_RULE, min: 6 }, 'min mayor que last'], [{ ...MEASURED_RULE, max: 'mucho' }, 'un techo que no es número'], [[5], 'una lista']]) {
    const broken = measuredLab({ measured: rule });
    refuses(run(['caps', '--weight-set', 'pr', '--measured', timesDir(broken, [[]]), '--suites', path.join(broken, 'suites.json'), '--weights', path.join(broken, 'weights.json')]),
      /suite_cap\.measured/, why);
  }
});

// ── merge: juntar lo que dejó cada trabajo ───────────────────────────────────────────────────────────────────────
const MOTIVE = (i) => `no medida: el trabajo ${i} no terminó`;
const BROKEN = (i) => `no medida: lo que publicó el trabajo ${i} está incompleto`;

/** Lo que el trabajo `i` de `of` tenía que correr, por nombre. */
function expected(dir, i, of, extra = []) { return list(dir, i, of, extra).lines.map((l) => path.basename(l)); }

/**
 * Deja en `<dir>/artifacts/suites-shard-<i>-a<intento>/` lo que publica un trabajo: la lista de las que corrió, las
 * fallas, la salida de cada roja y, si terminó, la marca (cuántas corrió y cuántas fallas anotó). `ran` por defecto es
 * su lista entera. `mark` pisa el texto de la marca; `drop` borra archivos después de escribirlos (una bajada a medias).
 */
function artifact(dir, i, of, { ran, failures = [], red = {}, finished = true, attempt = 1, mark, drop = [], retries, only = [] } = {}) {
  const a = path.join(dir, 'artifacts', `suites-shard-${i}-a${attempt}`);
  fs.mkdirSync(path.join(a, 'red-output'), { recursive: true });
  const didRun = ran || expected(dir, i, of, only);
  // Las dos pasadas de cada roja (sólo el control de cada cambio reintenta): texto tal cual, o un objeto.
  if (retries !== undefined) fs.writeFileSync(path.join(a, 'retries.json'), typeof retries === 'string' ? retries : JSON.stringify(retries));
  fs.writeFileSync(path.join(a, 'ran.txt'), didRun.map((n) => `${n}\n`).join(''));
  fs.writeFileSync(path.join(a, 'failures.txt'), failures.map((n) => `${n}\n`).join(''));
  for (const [name, text] of Object.entries(red)) fs.writeFileSync(path.join(a, 'red-output', `${name}.txt`), text);
  if (finished) fs.writeFileSync(path.join(a, 'finished'), mark !== undefined ? mark : `${didRun.length} ${failures.length}\n`);
  for (const f of drop) fs.rmSync(path.join(a, f));
  return a;
}
function merge(dir, of, extra = []) {
  const out = path.join(dir, 'merged');
  const r = run(['merge', '--of', String(of), '--artifacts', path.join(dir, 'artifacts'), '--out', out,
    '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), ...extra]);
  const read = (f) => (fs.existsSync(path.join(out, f)) ? fs.readFileSync(path.join(out, f), 'utf8').split('\n').filter(Boolean) : null);
  const retries = fs.existsSync(path.join(out, 'retries.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'retries.json'), 'utf8')) : null;
  return { ...r, dir: out, ran: read('ran.txt'), failures: read('failures.txt'), retries };
}

test('SuitesShard_Merge_AllShardsFinishedGreen_EverySuiteRanAndNothingFailed', () => {
  const dir = lab();
  for (const i of [1, 2, 3]) artifact(dir, i, 3);
  const m = merge(dir, 3);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual([...m.ran].sort(), ALL);
  assert.deepStrictEqual(m.failures, []);
  assert.doesNotMatch(m.out, /task\.logissue/, 'una noche entera no levanta ningún aviso');
});

test('SuitesShard_Merge_RedAndAbsentSuites_KeepTheirNameAndTheirOutput', () => {
  const dir = lab();
  const two = expected(dir, 2, 2);
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, {
    ran: two.filter((n) => n !== 'e-fast.test.js'),
    failures: ['d-medium.test.sh', 'e-fast.test.js(ausente)'],
    red: { 'd-medium.test.sh': 'MAL  — el chequeo 3\nFALLARON 1\n' },
  });
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.failures, ['d-medium.test.sh', 'e-fast.test.js(ausente)']);
  assert.ok(!m.ran.includes('e-fast.test.js'), 'la ausente no corrió');
  assert.strictEqual(fs.readFileSync(path.join(m.dir, 'red-output', 'd-medium.test.sh.txt'), 'utf8'), 'MAL  — el chequeo 3\nFALLARON 1\n');
  assert.doesNotMatch(m.out, /task\.logissue type=error/, 'una roja no es un trabajo sin terminar');
});

test('SuitesShard_Merge_SuiteCutByItsCap_IsNotMeasuredWithItsMotive', () => {
  // El trabajo corta una suite que pasó su tope y la anota él mismo como no medida, con el motivo.
  // Eso no es una bajada a medias: el trabajo terminó y lo demás vale.
  const dir = lab();
  const two = expected(dir, 2, 2);
  const cut = two[0];
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, { failures: [`${cut}(no-medida)`], red: { [`${cut}(no-medida)`]: 'NO se midió: pasó el tope de 200 s\n' } });
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.failures, [`${cut}(no-medida)`], 'la cortada, una sola vez y con su marca');
  assert.ok(m.ran.includes(two[1]), 'lo demás del trabajo vale');
  assert.strictEqual(fs.readFileSync(path.join(m.dir, 'red-output', `${cut}(no-medida).txt`), 'utf8'), 'NO se midió: pasó el tope de 200 s\n',
    'el motivo es el del trabajo, no «no terminó»');
  assert.doesNotMatch(m.out, /task\.logissue type=error/, 'una suite cortada no es un trabajo sin terminar');

  // Sin el archivo del motivo, el de siempre.
  fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, { failures: [`${cut}(no-medida)`] });
  const bare = merge(dir, 2);
  assert.deepStrictEqual(bare.failures, [`${cut}(no-medida)`]);
  assert.match(fs.readFileSync(path.join(bare.dir, 'red-output', `${cut}(no-medida).txt`), 'utf8'), /no medida/);

  // Una «no medida» que el trabajo no corrió, o que no era de su lista, no cuadra: no se le cree a nada del trabajo.
  for (const [name, ran, what] of [[cut, two.slice(1), 'que no figura entre las ejecuciones'], [expected(dir, 1, 2)[0], two, 'ajena']]) {
    fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
    artifact(dir, 1, 2);
    artifact(dir, 2, 2, { ran, failures: [`${name}(no-medida)`] });
    const m2 = merge(dir, 2);
    assert.strictEqual(fs.readFileSync(path.join(m2.dir, 'red-output', `${two[1]}(no-medida).txt`), 'utf8').trim(), BROKEN(2), what);
  }
});

test('SuitesShard_Merge_ShardWithoutArtifact_ItsSuitesAreNotMeasuredNeverGreen', () => {
  const dir = lab();
  artifact(dir, 1, 2);
  const m = merge(dir, 2);   // el trabajo 2 no publicó nada
  assert.strictEqual(m.code, 0, 'juntó: el reporte sale, con las no medidas adentro');
  const two = expected(dir, 2, 2);
  assert.deepStrictEqual(m.failures, two.map((n) => `${n}(no-medida)`), 'cada suite del trabajo ausente cuenta como falla');
  assert.deepStrictEqual(m.ran, ['a-slow.test.sh'], 'y ninguna se da por ejecución');
  for (const n of two) {
    assert.strictEqual(fs.readFileSync(path.join(m.dir, 'red-output', `${n}(no-medida).txt`), 'utf8').trim(), MOTIVE(2));
  }
  assert.match(m.out, /##vso\[task\.logissue type=error\].*trabajo 2 de 2/, 'y lo denuncia como error de la ejecución');
});

test('SuitesShard_Merge_ShardCutHalfway_KeepsWhatItMeasuredAndTheRestIsNotMeasured', () => {
  // El trabajo 2 corrió b (verde) y c (roja), arrancó d y lo cortaron: sin marca de terminado.
  const dir = lab();
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, {
    ran: ['b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh'],
    failures: ['c-skill.test.js'],
    red: { 'c-skill.test.js': 'not ok 1 - algo\n' },
    finished: false,
  });
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.failures, ['c-skill.test.js', 'd-medium.test.sh(no-medida)', 'e-fast.test.js(no-medida)',
    'f-new-without-weight.test.js(no-medida)', 'g-weekly.test.sh(no-medida)'],
    'la roja sigue roja; la que estaba corriendo cuando se cortó y las que no llegaron a arrancar, no medidas');
  assert.ok(m.ran.includes('b-fast.test.js') && !m.failures.some((f) => f.startsWith('b-fast')), 'la que terminó verde antes del corte sigue verde');
  assert.match(m.out, /##vso\[task\.logissue type=error\].*trabajo 2 de 2/);
});

test('SuitesShard_Merge_ShardCutWithSeveralRunning_EveryUnfinishedOneIsNotMeasured', () => {
  // Las suites corren de a varias (xargs -P) y ran.txt se escribe al ARRANCAR cada una. Al cortar el trabajo, b y d
  // pueden estar corriendo a la vez: «la última de ran.txt» dejaría a b como verde sin haber terminado.
  // Con done.txt (cada suite que termina, de cualquier forma) se sabe cuáles no terminaron.
  const dir = lab();
  artifact(dir, 1, 2);
  const a = artifact(dir, 2, 2, {
    ran: ['b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh'],
    failures: ['c-skill.test.js'],
    red: { 'c-skill.test.js': 'not ok 1 - algo\n' },
    finished: false,
  });
  fs.writeFileSync(path.join(a, 'done.txt'), 'c-skill.test.js\n');
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.failures, ['c-skill.test.js', 'b-fast.test.js(no-medida)', 'd-medium.test.sh(no-medida)', 'e-fast.test.js(no-medida)',
    'f-new-without-weight.test.js(no-medida)', 'g-weekly.test.sh(no-medida)'],
    'b y d arrancaron y no terminaron: las dos no medidas, no sólo la última');

  // Con done.txt y la marca de terminado, done.txt no cambia nada: el trabajo pasó por toda su lista.
  fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
  artifact(dir, 1, 2);
  const b = artifact(dir, 2, 2);
  fs.writeFileSync(path.join(b, 'done.txt'), expected(dir, 2, 2).map((n) => `${n}\n`).join(''));
  assert.deepStrictEqual(merge(dir, 2).failures, [], 'un trabajo terminado y verde sigue verde');
});

test('SuitesShard_Merge_ShardSaysFinishedButSkippedSuites_ThoseAreNotMeasured', () => {
  // La marca está, pero el trabajo no pasó por toda su lista: la marca no alcanza para darlas por verdes.
  const dir = lab();
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, { ran: ['b-fast.test.js', 'c-skill.test.js'] });
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.failures, ['d-medium.test.sh(no-medida)', 'e-fast.test.js(no-medida)',
    'f-new-without-weight.test.js(no-medida)', 'g-weekly.test.sh(no-medida)']);
  assert.ok(m.ran.includes('c-skill.test.js') && !m.failures.some((f) => f.startsWith('c-skill')), 'con la marca puesta, la última que corrió terminó');
  assert.match(m.out, /##vso\[task\.logissue type=error\]/);
});

// ── lo que publicó un trabajo no se cree sin mirar ─────────────────────────────────
/** Todas las suites del trabajo `i` quedaron no medidas, con el motivo «incompleto», y la corrida lo denuncia. */
function wholeShardUnmeasured(m, dir, i, of, what) {
  assert.strictEqual(m.code, 0, m.err);
  const its = expected(dir, i, of);
  for (const n of its) {
    assert.ok(m.failures.includes(`${n}(no-medida)`), `${what}: ${n} tenía que quedar no medida — ${m.failures}`);
    assert.ok(!m.ran.includes(n), `${what}: ${n} no puede figurar entre las ejecuciones`);
    assert.strictEqual(fs.readFileSync(path.join(m.dir, 'red-output', `${n}(no-medida).txt`), 'utf8').trim(), BROKEN(i));
  }
  assert.strictEqual(m.failures.length, its.length, `${what}: sólo las de ese trabajo — ${m.failures}`);
  assert.match(m.out, new RegExp(`##vso\\[task\\.logissue type=error\\].*trabajo ${i} de ${of}`), `${what}: la ejecución lo denuncia`);
}

test('SuitesShard_Merge_ArtifactWithoutItsFailuresFile_IsNotReadAsGreen', () => {
  // Una bajada a medias: la carpeta está, con su marca, pero falta la lista de fallas. «No hay archivo» no es «no hubo fallas».
  const dir = lab();
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, { failures: ['d-medium.test.sh'], red: { 'd-medium.test.sh': 'MAL\n' }, drop: ['failures.txt'] });
  wholeShardUnmeasured(merge(dir, 2), dir, 2, 2, 'sin failures.txt');
});

test('SuitesShard_Merge_ArtifactWithoutItsRanFile_IsNotReadAsGreen', () => {
  const dir = lab();
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, { drop: ['ran.txt'] });
  wholeShardUnmeasured(merge(dir, 2), dir, 2, 2, 'sin ran.txt');
  const cut = lab();
  artifact(cut, 1, 2);
  artifact(cut, 2, 2, { finished: false, drop: ['failures.txt'] });
  wholeShardUnmeasured(merge(cut, 2), cut, 2, 2, 'cortado y sin failures.txt');
});

test('SuitesShard_Merge_FinishedMarkThatDoesNotMatchWhatWasPublished_IsNotBelieved', () => {
  // La marca dice cuántas corrió y cuántas fallas anotó. Si lo publicado trae otra cuenta, algo se perdió en el camino.
  for (const [what, options] of [
    ['la marca dice 5 ejecuciones y hay 6', { mark: '5 0\n' }],
    ['la marca dice 1 falla y no hay ninguna (la roja se perdió)', { mark: '6 1\n' }],
    ['la marca no trae la cuenta', { mark: 'listo\n' }],
    ['la marca está vacía', { mark: '' }],
  ]) {
    const dir = lab();
    artifact(dir, 1, 2);
    artifact(dir, 2, 2, options);
    wholeShardUnmeasured(merge(dir, 2), dir, 2, 2, what);
  }
});

test('SuitesShard_Merge_NamesThatWereNotInItsList_AreNotCounted', () => {
  // Un nombre que el trabajo no tenía en su lista no suma a las corridas: lo publicado no es de este reparto.
  const dir = lab();
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, { ran: [...expected(dir, 2, 2), 'a-slow.test.sh', 'inventada.test.sh'] });
  const m = merge(dir, 2);
  wholeShardUnmeasured(m, dir, 2, 2, 'un nombre ajeno en ran.txt');
  assert.deepStrictEqual(m.ran, ['a-slow.test.sh'], 'sólo lo del trabajo 1, y una sola vez');
  const red = lab();
  artifact(red, 1, 2);
  artifact(red, 2, 2, { failures: ['e-fast.test.js', 'inventada.test.sh'] });
  wholeShardUnmeasured(merge(red, 2), red, 2, 2, 'una falla ajena en failures.txt');
  const never = lab();
  artifact(never, 1, 2);
  artifact(never, 2, 2, { ran: ['b-fast.test.js'], failures: ['c-skill.test.js'], finished: false });
  wholeShardUnmeasured(merge(never, 2), never, 2, 2, 'una roja que no figura entre las ejecuciones');
});

// ── un trabajo reintentado desde Azure publica otro artefacto ──────────────────────
test('SuitesShard_Merge_RetriedShard_TakesItsLatestAttempt', () => {
  // El intento 1 se cortó; alguien lo reintentó y el intento 2 corrió todo: la noche queda entera.
  const dir = lab();
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, { ran: ['b-fast.test.js'], finished: false, attempt: 1 });
  artifact(dir, 2, 2, { failures: ['d-medium.test.sh'], red: { 'd-medium.test.sh': 'MAL  — el del intento 2\n' }, attempt: 2 });
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual([...m.ran].sort(), ALL);
  assert.deepStrictEqual(m.failures, ['d-medium.test.sh'], 'vale lo del último intento, entero');
  assert.match(fs.readFileSync(path.join(m.dir, 'red-output', 'd-medium.test.sh.txt'), 'utf8'), /intento 2/);
  assert.doesNotMatch(m.out, /task\.logissue/, 'un reintento que terminó no deja ningún aviso');
  assert.match(m.out, /trabajo 2 de 2 \(intento 2\)/, 'y dice qué intento leyó');
});

test('SuitesShard_Merge_RetriedShard_TheLatestAttemptRulesEvenIfItIsWorse', () => {
  // El último intento es lo último que se supo de ese trabajo: no se elige el intento que conviene. Y es por número: 10 > 9.
  const dir = lab();
  artifact(dir, 1, 2);
  artifact(dir, 2, 2, { attempt: 9 });
  artifact(dir, 2, 2, { ran: ['b-fast.test.js', 'c-skill.test.js'], finished: false, attempt: 10 });
  const m = merge(dir, 2);
  assert.deepStrictEqual(m.failures, ['c-skill.test.js(no-medida)', 'd-medium.test.sh(no-medida)', 'e-fast.test.js(no-medida)',
    'f-new-without-weight.test.js(no-medida)', 'g-weekly.test.sh(no-medida)']);
  assert.match(m.out, /##vso\[task\.logissue type=error\].*trabajo 2 de 2 \(intento 10\)/);
});

test('SuitesShard_Merge_FoldersWithAnotherName_AreNotArtifactsOfAShard', () => {
  // Sólo cuenta `suites-shard-<i>-a<intento>`: una carpeta con otro nombre no es lo que publicó un trabajo.
  const dir = lab();
  artifact(dir, 1, 2);
  const real = artifact(dir, 2, 2);
  for (const name of ['suites-shard-2', 'suites-shard-2-a', 'suites-shard-2-a1x', 'suites-shard-02-a1', 'suites-shard-2-a1-copia']) {
    fs.cpSync(real, path.join(dir, 'artifacts', name), { recursive: true });
  }
  fs.rmSync(real, { recursive: true });
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.failures, expected(dir, 2, 2).map((n) => `${n}(no-medida)`));
  assert.strictEqual(fs.readFileSync(path.join(m.dir, 'red-output', 'b-fast.test.js(no-medida).txt'), 'utf8').trim(), MOTIVE(2), 'no publicó: el motivo de siempre');
});

test('SuitesShard_Merge_NoArtifactsAtAll_EverySuiteIsNotMeasured', () => {
  const dir = lab();
  const m = merge(dir, 3);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.ran, []);
  assert.deepStrictEqual([...m.failures].sort(), ALL.map((n) => `${n}(no-medida)`));
  assert.strictEqual((m.out.match(/##vso\[task\.logissue type=error\]/g) || []).length, 3, 'un error por trabajo');
});

test('SuitesShard_Merge_EverySuiteEndsInTheReportOneWayOrAnother', () => {
  // La garantía entera: pase lo que pase con cada trabajo, ninguna suite de la lista queda sin nombrar.
  const scenarios = [
    (d) => { artifact(d, 1, 3); artifact(d, 2, 3); artifact(d, 3, 3); },
    (d) => { artifact(d, 1, 3); artifact(d, 3, 3, { finished: false }); },
    (d) => { artifact(d, 2, 3, { ran: [] , finished: false }); },
    () => {},
  ];
  for (const [k, prepare] of scenarios.entries()) {
    const dir = lab();
    prepare(dir);
    const m = merge(dir, 3);
    assert.strictEqual(m.code, 0, m.err);
    const named = new Set([...m.ran, ...m.failures.map((f) => f.replace(/\((ausente|no-medida)\)$/, ''))]);
    assert.deepStrictEqual([...named].sort(), ALL, `escenario ${k}: alguna suite no quedó ni ejecución ni en la lista de fallas`);
  }
});

// ── las dos pasadas de cada roja (sólo el control de cada cambio reintenta) ───────────────────────────────────────
test('SuitesShard_Merge_Retries_AreJoinedFromEveryShard', () => {
  const dir = lab();
  const [one, two] = [expected(dir, 1, 2), expected(dir, 2, 2)];
  artifact(dir, 1, 2, { failures: [one[0]], retries: { [one[0]]: { primera: 'rojo', segunda: 'rojo' } } });
  artifact(dir, 2, 2, { retries: { [two[1]]: { primera: 'rojo', segunda: 'verde' } } });
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.retries, { [one[0]]: { primera: 'rojo', segunda: 'rojo' }, [two[1]]: { primera: 'rojo', segunda: 'verde' } },
    'la firme y la intermitente, cada una de su trabajo, en un solo archivo');
  assert.deepStrictEqual(m.failures, [one[0]], 'la intermitente no es una falla: pasó en la 2ª');
});

test('SuitesShard_Merge_WithoutRetries_TheJoinedFileIsEmpty', () => {
  // El nocturno no reintenta y no publica el archivo: eso no es «lo publicado está incompleto».
  const dir = lab();
  artifact(dir, 1, 2);
  artifact(dir, 2, 2);
  const m = merge(dir, 2);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.retries, {});
  assert.doesNotMatch(m.out, /task\.logissue/);
});

test('SuitesShard_Merge_RetriesThatDoNotAddUp_TheWholeShardIsNotBelieved', () => {
  // Las dos pasadas tienen que cuadrar con lo publicado: una firme que no figura como falla, una intermitente que sí
  // figura, una suite que no corrió, una que no era de su lista o un archivo roto son una bajada a medias o un error.
  const dir = lab();
  const [one, two] = [expected(dir, 1, 2), expected(dir, 2, 2)];
  const bad = [
    ['{roto', 'no se deja leer'],
    [JSON.stringify([1, 2]), 'no es un objeto'],
    [{ [one[0]]: { primera: 'rojo', segunda: 'rojo' } }, 'firme sin falla'],
    [{ [two[0]]: { primera: 'rojo', segunda: 'verde' } }, 'ajena (del otro trabajo)'],
    [{ [one[0]]: { primera: 'rojo', segunda: 'quizás' } }, 'pasada sin sentido'],
  ];
  for (const [retries, what] of bad) {
    fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
    artifact(dir, 1, 2, { retries });
    artifact(dir, 2, 2);
    const m = merge(dir, 2);
    assert.strictEqual(m.code, 0, `${what}: ${m.err}`);
    for (const name of one) assert.ok(m.failures.includes(`${name}(no-medida)`), `${what}: ${name} no puede darse por medida — ${m.failures}`);
    assert.strictEqual(fs.readFileSync(path.join(m.dir, 'red-output', `${one[0]}(no-medida).txt`), 'utf8').trim(), BROKEN(1), what);
    assert.deepStrictEqual(m.retries, {}, `${what}: de un trabajo que no se cree no se toma nada`);
  }
  // Y la intermitente que figura como falla también se niega (verde en la 2ª y anotada roja: no cuadra).
  fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
  artifact(dir, 1, 2, { failures: [one[0]], retries: { [one[0]]: { primera: 'rojo', segunda: 'verde' } } });
  artifact(dir, 2, 2);
  assert.ok(merge(dir, 2).failures.includes(`${one[0]}(no-medida)`), 'intermitente anotada como falla');
});

test('SuitesShard_Merge_BadRequest_Exits2AndWritesNothing', () => {
  const dir = lab();
  artifact(dir, 1, 2);
  const out = path.join(dir, 'merged');
  const base = ['--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')];
  const bad = run(['merge', '--of', '0', '--artifacts', path.join(dir, 'artifacts'), '--out', out, ...base]);
  refuses(bad, /--of/, 'merge con 0 trabajos');
  refuses(run(['merge', '--of', '2', '--out', out, ...base]), /--artifacts/, 'merge sin --artifacts');
  refuses(run(['merge', '--of', '2', '--artifacts', path.join(dir, 'artifacts'), ...base]), /--out/, 'merge sin --out');
  refuses(run(['merge', '--of', '2', '--artifacts', path.join(dir, 'artifacts'), '--out', out, '--suites', path.join(dir, 'no-existe.json'), '--weights', path.join(dir, 'weights.json')]),
    /suites\.json|no-existe\.json/, 'merge sin lista de suites');
  assert.ok(!fs.existsSync(path.join(out, 'ran.txt')) && !fs.existsSync(path.join(out, 'failures.txt')), 'un pedido negado no deja un resultado a medias');
});

// ── las suites que corren solas pasan al trabajo del banco (`--exclusive-apart`) ─────────────────
// En la validación de una rama, una suite `exclusive` corre SOLA al final de un trabajo de suites, y el trabajo del
// banco termina antes y deja su carril ocioso. Con `--exclusive-apart` las exclusivas salen del reparto y forman la
// lista del trabajo del banco
// (`--shard bench`). El nocturno no pasa la opción: para él no cambia nada.
const APART = ['--exclusive-apart'];
const EXCL_SUITES = {
  diarias: LAB_SUITES.diarias.map((s) => (/a-slow|e-fast/.test(s.ruta) ? { ...s, exclusive: true } : s)),
  semanales: LAB_SUITES.semanales,
};
const EXCL = ['a-slow.test.sh', 'e-fast.test.js'];
const names = (r) => r.lines.map((l) => path.basename(l));

test('T47 SuitesShard_ExclusiveSuitesGoToTheBenchJob — las que corren solas salen del reparto y forman la lista del trabajo del banco', () => {
  const dir = lab({ suites: EXCL_SUITES });
  for (const of of [1, 2, 3]) {
    const seen = [];
    for (let i = 1; i <= of; i += 1) {
      const r = list(dir, i, of, APART);
      assert.strictEqual(r.code, 0, `trabajo ${i} de ${of}: ${r.err}`);
      for (const n of names(r)) { assert.ok(!EXCL.includes(n), `${n} corre sola: no va en un trabajo de suites`); seen.push(n); }
    }
    const bench = list(dir, 'bench', of, APART);
    assert.strictEqual(bench.code, 0, bench.err);
    assert.deepStrictEqual(names(bench), EXCL, 'la lista del trabajo del banco: las exclusivas, en el orden de suites.json');
    assert.deepStrictEqual([...seen, ...names(bench)].sort(), [...ALL].sort(), `con ${of} trabajo(s): entre todos corren la lista entera, y ninguna dos veces`);
  }
  // el reparto de las que quedan es el de siempre, sobre ellas: por peso (40 · 30 · 20 · 3 · 3), sin contar las que salieron
  const two = [1, 2].map((i) => names(list(dir, i, 2, APART)));
  assert.deepStrictEqual(two, [['b-fast.test.js', 'd-medium.test.sh', 'f-new-without-weight.test.js'], ['c-skill.test.js', 'g-weekly.test.sh']],
    'd-medium (40) con las dos livianas; g-weekly (30) con c-skill (20): 46 y 50 s');
  // sin la opción, nada cambió: la exclusiva más pesada sigue cayendo en un trabajo de suites (el nocturno)
  assert.ok([1, 2].some((i) => names(list(dir, i, 2)).includes('a-slow.test.sh')), 'sin --exclusive-apart, a-slow va en un trabajo, como siempre');
  refuses(list(dir, 'bench', 2), /--shard/, '«bench» sin --exclusive-apart no es un trabajo');
});

test('T47 SuitesShard_ExclusiveApart_JobsCountsTheWeightOfTheRest — cuántos trabajos sale del peso de las que quedan', () => {
  const dir = lab({ suites: EXCL_SUITES });
  const jobs = (extra) => run(['jobs', '--max', '3', '--budget', '60', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), ...extra]);
  // todo el plan: 100 + 40 + 30 + 20 + 3·3 = 199 s → 4, con tope 3. Sin a-slow (100) ni e-fast (3): 96 s → 2.
  assert.strictEqual(jobs([]).out.trim(), '3', 'sin la opción cuenta todo');
  const apart = jobs(APART);
  assert.strictEqual(apart.code, 0, apart.err);
  assert.strictEqual(apart.out.trim(), '2', 'con la opción cuenta sólo las que corren en los trabajos de suites');
  assert.match(apart.err, /2 suite\(s\) que corren solas van al trabajo del banco/, 'y lo dice');
  const plan = run(['plan', '--of', '2', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), ...APART]);
  assert.strictEqual(plan.code, 0, plan.err);
  assert.match(plan.out, /trabajo del banco: 2 suite\(s\) que corren solas · ~103 s/, plan.out);
});

test('T47 SuitesShard_ExclusiveApart_NoExclusiveSuites_SamePartitionAsBefore — sin exclusivas el reparto y la matriz son los de antes', () => {
  const dir = lab();
  for (const of of [1, 2, 3]) {
    for (let i = 1; i <= of; i += 1) assert.deepStrictEqual(list(dir, i, of, APART).lines, list(dir, i, of).lines, `trabajo ${i} de ${of}`);
  }
  const base = ['--max', '3', '--budget', '60', '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')];
  assert.strictEqual(run(['jobs', ...base, ...APART]).out, run(['jobs', ...base]).out, 'el mismo número de trabajos');
  // el trabajo del banco no tiene suites: lo dice con su propio código (3), sin lista — ni error ni «lista vacía»
  const bench = list(dir, 'bench', 2, APART);
  assert.strictEqual(bench.code, 3, `sale 3: no le toca ninguna (salió ${bench.code}) ${bench.err}`);
  assert.strictEqual(bench.out, '', 'sin lista');
  assert.match(bench.err, /ninguna suite corre sola en este plan/);
});

test('T47 SuitesShard_ExclusiveApart_EverythingIsExclusive_OneEmptySuitesJob — si todo corre solo, un trabajo de suites vacío y el del banco con todo', () => {
  const dir = lab({ suites: EXCL_SUITES });
  const only = path.join(dir, 'only.txt');
  fs.writeFileSync(only, `${EXCL.join('\n')}\n`);
  const base = ['--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), '--only', only, ...APART];
  const jobs = run(['jobs', '--max', '3', '--budget', '60', ...base]);
  assert.strictEqual(jobs.code, 0, jobs.err);
  assert.strictEqual(jobs.out.trim(), '1', 'un trabajo de suites igual: la matriz no puede quedar sin patas');
  const one = list(dir, 1, 1, ['--only', only, ...APART]);
  assert.strictEqual(one.code, 3, `el trabajo de suites no tiene nada que correr: sale 3 (salió ${one.code}) ${one.err}`);
  assert.strictEqual(one.out, '');
  assert.match(one.err, /todas las suites de este plan corren solas/);
  assert.deepStrictEqual(names(list(dir, 'bench', 1, ['--only', only, ...APART])), EXCL);
  refuses(list(dir, 1, 2, ['--only', only, ...APART]), /--of 2 pasa la cantidad/, 'dos trabajos de suites para ninguna suite');
});

test('T47 SuitesShard_ExclusiveApart_MergeJoinsTheBenchJob — el veredicto junta lo del trabajo del banco, y si falta son no medidas', () => {
  const dir = lab({ suites: EXCL_SUITES });
  const bench = (extra = {}) => {
    const a = path.join(dir, 'artifacts', `suites-shard-bench-a${extra.attempt || 1}`);
    fs.mkdirSync(path.join(a, 'red-output'), { recursive: true });
    const ran = extra.ran || EXCL; const failures = extra.failures || [];
    fs.writeFileSync(path.join(a, 'ran.txt'), ran.map((n) => `${n}\n`).join(''));
    fs.writeFileSync(path.join(a, 'failures.txt'), failures.map((n) => `${n}\n`).join(''));
    for (const n of failures) fs.writeFileSync(path.join(a, 'red-output', `${n}.txt`), 'salió roja\n');
    if (extra.finished !== false) fs.writeFileSync(path.join(a, 'finished'), `${ran.length} ${failures.length}\n`);
  };
  const shards = () => { for (const i of [1, 2]) artifact(dir, i, 2, { only: APART }); };
  // todo publicado y verde
  shards(); bench();
  let m = merge(dir, 2, APART);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual([...m.ran].sort(), [...ALL].sort(), 'corrieron todas: las de los trabajos de suites y las del banco');
  assert.deepStrictEqual(m.failures, []);
  assert.match(m.out, /trabajo del banco: terminó · 2 ejecución\(es\)/);
  // una exclusiva roja en el trabajo del banco conserva su nombre y su salida
  fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
  shards(); bench({ failures: ['a-slow.test.sh'] });
  m = merge(dir, 2, APART);
  assert.deepStrictEqual(m.failures, ['a-slow.test.sh']);
  assert.ok(fs.existsSync(path.join(m.dir, 'red-output', 'a-slow.test.sh.txt')));
  // el trabajo del banco no publicó sus suites: no medidas, con su motivo, y se denuncia — nunca verdes ni «no corrieron»
  fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
  shards();
  m = merge(dir, 2, APART);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual([...m.failures].sort(), EXCL.map((n) => `${n}(no-medida)`).sort(), 'sin lo del banco, sus exclusivas son no medidas');
  assert.strictEqual(fs.readFileSync(path.join(m.dir, 'red-output', 'a-slow.test.sh(no-medida).txt'), 'utf8').trim(), 'no medida: el trabajo del banco no terminó');
  assert.match(m.out, /##vso\[task\.logissue type=error\]El trabajo del banco de las suites no terminó: no publicó lo que midió/);
  // cortado a mitad de camino: lo que midió vale, lo demás no se midió
  fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
  shards(); bench({ ran: ['a-slow.test.sh'], finished: false });
  m = merge(dir, 2, APART);
  assert.ok(m.failures.includes('e-fast.test.js(no-medida)'), `la que no llegó a correr: ${m.failures}`);
  // el intento más alto del trabajo del banco es el que vale
  fs.rmSync(path.join(dir, 'artifacts'), { recursive: true, force: true });
  shards(); bench({ failures: ['a-slow.test.sh'] }); bench({ attempt: 2 });
  assert.deepStrictEqual(merge(dir, 2, APART).failures, [], 'el segundo intento, verde, pisa al primero');
  // sin exclusivas en el plan, el veredicto no espera nada del banco
  const plain = lab();
  for (const i of [1, 2]) artifact(plain, i, 2);
  m = merge(plain, 2, APART);
  assert.deepStrictEqual(m.failures, [], 'un plan sin exclusivas no pide lo del banco');
  assert.doesNotMatch(m.out, /trabajo del banco/);
});

test('T47 SuitesShard_ExclusiveApart_RealList_ExportRealRunsInTheBenchJob — con la lista de verdad, export-real deja los trabajos de suites', () => {
  const real = ['--suites', REAL_SUITES, '--weights', REAL_WEIGHTS, '--weight-set', 'pr', '--skills', '/S', '--scripts', '/R'];
  const bench = names(run(['list', '--shard', 'bench', '--of', '2', ...real, ...APART]));
  const config = JSON.parse(fs.readFileSync(REAL_SUITES, 'utf8'));
  // export-real es del interno: la copia pública no la trae en su suites.json (la saca el exportador). Ahí se mide el
  // resto (la lista del banco son las exclusive de la lista), no su presencia.
  const exportRealListed = [...config.diarias, ...(config.semanales || [])].some((s) => path.posix.basename(s.ruta) === 'export-real.test.sh');
  if (exportRealListed) assert.ok(bench.includes('export-real.test.sh'), `export-real corre en el trabajo del banco: ${bench}`);
  const exclusive = [...config.diarias, ...(config.semanales || [])].filter((s) => s.exclusive).map((s) => path.posix.basename(s.ruta));
  assert.deepStrictEqual([...bench].sort(), [...exclusive].sort(), 'la lista del banco son exactamente las exclusive de suites.json');
  for (const i of [1, 2]) {
    const mine = names(run(['list', '--shard', String(i), '--of', '2', ...real, ...APART]));
    assert.ok(mine.length > 50 && !mine.some((n) => exclusive.includes(n)), `el trabajo ${i} no lleva ninguna exclusiva`);
  }
});

// ── el reparto con lo medido (`--measured` en list, plan, merge, jobs y long) ──────────────────────────────────────
// Los pesos se escriben a mano y en el agente de Azure las suites tardan el doble: los trabajos llegaban llenos y no
// quedaba tiempo para reintentar una cortada. Con la carpeta de tiempos, el peso de cada suite es la mediana de sus
// últimas pasadas medidas, con la misma regla que los topes (`suite_cap.measured`).
const SPLIT_SET = { runs: [1], default: 2, job_budget: 60, job_deadline: 80, job_budget_measured: 1450, job_deadline_measured: 2650,
  suite_cap: { factor: 2, floor: 180, measured: MEASURED_RULE }, weights: { 'a-slow.test.sh': 151 } };
const splitLab = (set = SPLIT_SET) => lab({ weights: { ...LAB_WEIGHTS, pr: set } });
/** `count` pasadas de Azure, una por día, con los segundos de cada suite. */
const passes = (count, seconds) => Array.from({ length: count }, (_, i) => [at(i + 1), Object.fromEntries(Object.entries(seconds).map(([n, s]) => [n, [s]]))]);
const splitArgs = (dir, names, times) => [...(names ? ['--only', onlyFile(dir, names)] : []), '--weight-set', 'pr', ...(times ? ['--measured', times] : []),
  '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')];

test('Shard_Measured_MedianIsTheWeight — el peso es la mediana de las 5 pasadas más nuevas; con menos de 3, el de siempre', () => {
  const dir = splitLab();
  const times = timesDir(dir, [
    // d-medium: 7 pasadas; las dos más viejas (10 y 20 s) bajarían la mediana si contaran
    [[at(9), { 'd-medium.test.sh': [303] }], [at(1), { 'd-medium.test.sh': [10] }], [at(5), { 'd-medium.test.sh': [301] }],
      [at(2), { 'd-medium.test.sh': [20] }], [at(7), { 'd-medium.test.sh': [290] }], [at(8), { 'd-medium.test.sh': [303] }],
      [at(6), { 'd-medium.test.sh': [310] }]],
    // a-slow: 2 pasadas, no alcanzan: su peso de pr (151). b-fast: la pasada cortada (95 s, exit 124) es la mediana.
    // c-skill: 4 pasadas, la mediana de las que hay.
    [[at(1), { 'a-slow.test.sh': [900], 'b-fast.test.js': [40], 'c-skill.test.js': [200] }],
      [at(2), { 'a-slow.test.sh': [900], 'b-fast.test.js': [95, 124], 'c-skill.test.js': [201] }],
      [at(3), { 'b-fast.test.js': [100], 'c-skill.test.js': [300] }], [at(4), { 'c-skill.test.js': [400] }]],
  ]);
  const r = run(['plan', '--of', '1', ...splitArgs(dir, ['a-slow.test.sh', 'b-fast.test.js', 'd-medium.test.sh'], times)]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.lines[0], /trabajo 1 de 1: 3 suite\(s\) · ~549 s/, '303 + 151 + 95');
  const four = run(['plan', '--of', '1', ...splitArgs(dir, ['c-skill.test.js'], times)]);
  assert.match(four.lines[0], /~251 s/, 'de 200, 201, 300 y 400: (201 + 300) / 2, redondeado');
});

test('Shard_Measured_BalancesByMeasured — el reparto pone una de 200 s medidos en cada trabajo', () => {
  const dir = splitLab();
  const times = timesDir(dir, [passes(3, { 'b-fast.test.js': 200, 'e-fast.test.js': 200, 'a-slow.test.sh': 100, 'c-skill.test.js': 100, 'd-medium.test.sh': 100, 'f-new-without-weight.test.js': 100 })]);
  const names = ['a-slow.test.sh', 'b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'e-fast.test.js', 'f-new-without-weight.test.js'];
  const plan = run(['plan', '--of', '2', ...splitArgs(dir, names, times)]);
  assert.strictEqual(plan.code, 0, plan.err);
  assert.match(plan.lines[0], /trabajo 1 de 2: 3 suite\(s\) · ~400 s/);
  assert.match(plan.lines[1], /trabajo 2 de 2: 3 suite\(s\) · ~400 s/);
  for (const i of [1, 2]) {
    const mine = expected(dir, i, 2, splitArgs(dir, names, times));
    assert.strictEqual(mine.filter((n) => ['b-fast.test.js', 'e-fast.test.js'].includes(n)).length, 1, `trabajo ${i}: ${mine}`);
  }
});

test('Shard_Measured_ListsAddUpToThePlan_MergeHasNoAbsent — list y merge con la misma carpeta reparten igual que plan', () => {
  const dir = splitLab();
  const names = ['a-slow.test.sh', 'b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'e-fast.test.js', 'f-new-without-weight.test.js'];
  const times = timesDir(dir, [passes(3, { 'b-fast.test.js': 200, 'e-fast.test.js': 200, 'a-slow.test.sh': 100, 'c-skill.test.js': 100, 'd-medium.test.sh': 100, 'f-new-without-weight.test.js': 100 })]);
  const measured = splitArgs(dir, names, times);
  const byWeight = splitArgs(dir, names, null);
  // por peso, a-slow (151) va sola; por lo medido, b y e (200) abren un trabajo cada una
  assert.deepStrictEqual(expected(dir, 1, 2, byWeight), ['a-slow.test.sh'], 'el juego reparte distinto por peso');
  const parts = [1, 2].map((i) => expected(dir, i, 2, measured));
  assert.deepStrictEqual(parts, [['a-slow.test.sh', 'b-fast.test.js', 'd-medium.test.sh'], ['c-skill.test.js', 'e-fast.test.js', 'f-new-without-weight.test.js']]);
  assert.deepStrictEqual([...parts[0], ...parts[1]].sort(), [...names].sort(), 'la unión es el plan, sin repetir ni faltar');
  for (const i of [1, 2]) artifact(dir, i, 2, { only: measured });
  const m = merge(dir, 2, measured);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.failures, [], 'merge espera de cada trabajo las suites de la partición medida');
  assert.deepStrictEqual([...m.ran].sort(), [...names].sort());
  // con merge por peso, lo publicado no cuadra: así se ve un reparto mezclado
  assert.notDeepStrictEqual(merge(dir, 2, byWeight).failures, [], 'mezclar peso y medido deja suites sin medir');
});

test('Shard_Measured_JobsUsesMeasuredBudget — cuántos trabajos sale de la carga medida y dice «s medidos»', () => {
  const dir = splitLab();
  const jobs = (seconds) => run(['jobs', '--max', '2', ...splitArgs(dir, ['a-slow.test.sh', 'd-medium.test.sh'],
    timesDir(lab(), [passes(3, { 'a-slow.test.sh': seconds / 2, 'd-medium.test.sh': seconds / 2 })]))]);
  const big = jobs(4000);
  assert.strictEqual(big.code, 0, big.err);
  assert.deepStrictEqual(big.lines, ['2']);
  assert.match(big.err, /suites: 2 trabajo\(s\) de un máximo de 2 · ~4000 s medidos · 1450 s medidos por trabajo · 2 medidas en Azure, 0 por peso/);
  assert.doesNotMatch(big.err, /de peso/);
  const small = jobs(1400);
  assert.deepStrictEqual(small.lines, ['1']);
  assert.match(small.err, /~1400 s medidos · 1450 s medidos por trabajo/);
});

test('Shard_Measured_LongKeepsRoomForARetry — el trabajo largo, por el más cargado, con lugar para reintentar una cortada', () => {
  const dir = splitLab();
  const long = (heavy) => run(['long', '--of', '2', ...splitArgs(dir, ['a-slow.test.sh', 'd-medium.test.sh'],
    timesDir(lab(), [passes(3, { 'a-slow.test.sh': heavy, 'd-medium.test.sh': 100 })]))]);
  const big = long(4103);
  assert.strictEqual(big.code, 0, big.err);
  assert.deepStrictEqual(big.lines, ['si'], 'el promedio (2101) entraría; el más cargado (4103) no');
  assert.match(big.err, /suites: ~4103 s medidos en el trabajo más cargado y en uno de 40 min entran ~2650, con lugar para reintentar sola una cortada: van los trabajos largos \(hacen falta ~62 min\)/);
  const fits = long(2600);
  assert.deepStrictEqual(fits.lines, ['no']);
  assert.match(fits.err, /~2600 s medidos en el trabajo más cargado .*entran ~2650, con lugar para reintentar sola una cortada: los trabajos de siempre/);
});

test('Shard_Measured_PlanSaysMeasuredAndByWeight — el total dice cuántas salieron medidas y cuántas por peso', () => {
  const dir = splitLab();
  const times = timesDir(dir, [passes(3, { 'a-slow.test.sh': 10, 'b-fast.test.js': 20, 'c-skill.test.js': 30 })]);
  const r = run(['plan', '--of', '1', ...splitArgs(dir, ['a-slow.test.sh', 'b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh'], times)]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /total: 4 suite\(s\) · ~100 s \(2 min\) · 3 medidas en Azure, 1 por peso\n$/, '10 + 20 + 30 medidas y d-medium por su peso (40)');
});

// ── el reparto con los tiempos del nocturno (`--measured-nightly`, fila 111b) ────────────────────────────────────
// La validación saltea las suites que el cambio no toca, así que muchas no juntan 3 pasadas medidas y caen a su peso
// escrito a mano (una nueva, al de por defecto). El nocturno las mide todas cada noche. Pero una suite no tarda lo
// mismo de noche que en la validación (clean-machine, export-real): la que tiene su peso propio en el juego pedido ya
// fue medida en la validación y lo conserva.
const NIGHTLY_WEIGHTS = { ...LAB_WEIGHTS, suite_cap: { factor: 2, floor: 90, measured: MEASURED_RULE }, pr: SPLIT_SET };
const nightlyLab = () => lab({ weights: NIGHTLY_WEIGHTS });
const nightlyArgs = (dir, names, times, nightly) => [...splitArgs(dir, names, times), '--measured-nightly', nightly];

test('T50 SuitesShard_MeasuredNightly_FillsOnlyTheOnesWithoutPassesOrOwnWeight — el nocturno sólo para las que no tienen pasadas ni peso propio', () => {
  const dir = nightlyLab();
  // en la validación: b-fast con 3 pasadas (20 s); las demás, ninguna
  const times = timesDir(dir, [passes(3, { 'b-fast.test.js': 20 })]);
  // de noche: todas, con otros tiempos
  const nightly = timesDir(lab(), [passes(5, { 'a-slow.test.sh': 900, 'b-fast.test.js': 500, 'd-medium.test.sh': 70, 'f-new-without-weight.test.js': 200 })]);
  const names = ['a-slow.test.sh', 'b-fast.test.js', 'd-medium.test.sh', 'f-new-without-weight.test.js', 'e-fast.test.js'];
  const r = run(['plan', '--of', '1', ...nightlyArgs(dir, names, times, nightly)]);
  assert.strictEqual(r.code, 0, r.err);
  // a-slow: su peso propio de pr (151), no los 900 de la noche · b-fast: lo medido en la validación (20), no los 500 ·
  // d-medium (40 del nocturno escrito a mano) y f-new (2 por defecto): lo medido de noche (70 y 200) · e-fast: nada medido, 2
  assert.match(r.lines[0], /trabajo 1 de 1: 5 suite\(s\) · ~443 s/, '151 + 20 + 70 + 200 + 2');
  assert.match(r.out, /total: 5 suite\(s\) · ~443 s \(\d+ min\) · 1 medidas en Azure, 2 del nocturno, 2 por peso\n$/);
});

test('T51 SuitesShard_MeasuredNightly_ListAndMergeSplitTheSame — list y merge con las mismas dos carpetas reparten igual que plan', () => {
  const dir = nightlyLab();
  const names = ['a-slow.test.sh', 'b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'e-fast.test.js', 'f-new-without-weight.test.js'];
  const times = timesDir(dir, [passes(3, { 'b-fast.test.js': 20 })]);
  const nightly = timesDir(lab(), [passes(3, { 'f-new-without-weight.test.js': 400 })]);
  const withNightly = nightlyArgs(dir, names, times, nightly);
  // f-new pesa 400 de noche: va sola a un trabajo; sin el nocturno pesa 2 y la que va sola es a-slow (151)
  assert.deepStrictEqual(expected(dir, 1, 2, withNightly), ['f-new-without-weight.test.js']);
  assert.notDeepStrictEqual(expected(dir, 1, 2, splitArgs(dir, names, times)), ['f-new-without-weight.test.js']);
  for (const i of [1, 2]) artifact(dir, i, 2, { only: withNightly });
  const m = merge(dir, 2, withNightly);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual(m.failures, [], 'merge espera de cada trabajo las suites del reparto con el nocturno');
});

test('T52 SuitesShard_MeasuredNightly_Refusals — sin --measured, sin juego, sin carpeta o sin la regla del nocturno: sale 2, sin lista', () => {
  const dir = nightlyLab();
  const times = timesDir(dir, [passes(3, { 'b-fast.test.js': 20 })]);
  const nightly = timesDir(lab(), [passes(3, { 'b-fast.test.js': 20 })]);
  const files = ['--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')];
  const cases = [
    [['--weight-set', 'pr', '--measured-nightly', nightly, ...files], /--measured-nightly va con --measured/],
    [['--measured', times, '--measured-nightly', nightly, ...files], /--measured-nightly va con --weight-set/],
    [['--weight-set', 'pr', '--measured', times, '--measured-nightly', path.join(dir, 'no-esta'), ...files], /--measured-nightly: la carpeta .* no existe/],
    [['--weight-set', 'pr', '--measured', times, '--measured-nightly', ...files], /--measured-nightly viene sin carpeta/],
  ];
  for (const [args, why] of cases) {
    const r = run(['plan', '--of', '1', ...args]);
    assert.strictEqual(r.code, 2, `${args.join(' ')}: ${r.out}${r.err}`);
    assert.strictEqual(r.out, '', 'sin lista');
    assert.match(r.err, why);
  }
  // el juego del nocturno sin su regla medida: la mediana de la noche no se adivina
  const bare = lab({ weights: { ...LAB_WEIGHTS, pr: SPLIT_SET } });
  const r = run(['plan', '--of', '1', '--weight-set', 'pr', '--measured', timesDir(bare, [passes(3, { 'b-fast.test.js': 20 })]), '--measured-nightly', nightly,
    '--suites', path.join(bare, 'suites.json'), '--weights', path.join(bare, 'weights.json')]);
  assert.strictEqual(r.code, 2, r.out + r.err);
  assert.match(r.err, /el juego del nocturno no trae «suite_cap\.measured»/);
});

test('T9 SuitesShard_TrabajoMasCargado_ConNombreYUmbral @story-8.280 @ac-12 @ac-17', () => {
  // El nocturno escribe, antes de correr, el trabajo más cargado con su número y sus minutos, del mismo reparto que
  // `plan`; si pasa `job_warn_minutes` del juego, avisa. El juego `pr` no trae umbral, y su `long` no cambia.
  const nightly = { ...LAB_WEIGHTS, job_warn_minutes: 50, suite_cap: { factor: 2, floor: 180, measured: MEASURED_RULE } };
  const dir = lab({ weights: { ...nightly, pr: SPLIT_SET } });
  const names = ['a-slow.test.sh', 'b-fast.test.js', 'c-skill.test.js', 'd-medium.test.sh', 'e-fast.test.js', 'f-new-without-weight.test.js', 'g-weekly.test.sh'];
  const args = (times, extra = []) => ['--of', '4', '--only', onlyFile(dir, names), ...(times ? ['--measured', times] : []), ...extra,
    '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json')];
  // a-slow: 55 min medidos; las demás, 10 min cada una. Cuatro trabajos: a-slow va sola.
  const times = timesDir(dir, [passes(3, { 'a-slow.test.sh': 3300, 'b-fast.test.js': 600, 'c-skill.test.js': 600, 'd-medium.test.sh': 600,
    'e-fast.test.js': 600, 'f-new-without-weight.test.js': 600, 'g-weekly.test.sh': 600 })]);
  const plan = run(['plan', ...args(times)]);
  const heavyIndex = plan.lines.findIndex((l) => /~3300 s/.test(l)) + 1;
  assert.ok(heavyIndex > 0, `plan pone a-slow sola: ${plan.out}`);
  const over = run(['heaviest', ...args(times)]);
  assert.strictEqual(over.code, 0, over.err);
  assert.deepStrictEqual(over.lines, [`${heavyIndex}\t3300\t55\tsi`], 'el número, los segundos, los minutos y si pasa el umbral');
  assert.match(over.err, new RegExp(`trabajo más cargado: el ${heavyIndex} de 4, ~55 min medidos: pasa el umbral de 50 min`));
  // por peso: a-slow pesa 100 s y no pasa; la frase dice que es por peso
  const byWeight = run(['heaviest', ...args(null)]);
  assert.strictEqual(byWeight.code, 0, byWeight.err);
  assert.match(byWeight.lines[0], /^\d\t\d+\t\d+\tno$/);
  assert.match(byWeight.err, /min de peso \(por peso: el reloj suele dar más\): no pasa el umbral de 50 min/);
  // el juego pr no trae umbral: no inventa uno
  const pr = run(['heaviest', ...args(null, ['--weight-set', 'pr'])]);
  assert.strictEqual(pr.code, 0, pr.err);
  assert.match(pr.lines[0], /^\d\t\d+\t\d+\t-$/);
  assert.match(pr.err, /el juego no trae umbral/);
  // un umbral roto frena, como cualquier número del juego
  const broken = lab({ weights: { ...nightly, job_warn_minutes: 'mucho' } });
  refuses(run(['heaviest', '--of', '2', '--suites', path.join(broken, 'suites.json'), '--weights', path.join(broken, 'weights.json')]), /job_warn_minutes/, 'un umbral que no es número');
  // AC 17: `long` del juego pr contesta igual que sin la clave nueva del nocturno
  const plain = lab({ weights: { ...LAB_WEIGHTS, pr: SPLIT_SET } });
  const longOf = (d) => run(['long', '--of', '2', '--weight-set', 'pr', '--suites', path.join(d, 'suites.json'), '--weights', path.join(d, 'weights.json')]);
  const before = longOf(plain);
  const after = longOf(dir);
  assert.strictEqual(before.code, 0, before.err);
  assert.deepStrictEqual([after.code, after.out, after.err], [before.code, before.out, before.err], 'long de la validación, byte por byte');
});

test('SuitesWeights_PrSetHasMeasuredJobNumbers — el juego pr trae lo medido que entra en un trabajo, y de dónde sale', () => {
  const pr = JSON.parse(fs.readFileSync(REAL_WEIGHTS, 'utf8')).pr;
  assert.strictEqual(pr.job_budget_measured, 1450, 'cuántos trabajos: 725 s de peso por la razón medido/peso (~2,0)');
  assert.strictEqual(pr.job_deadline_measured, 2650, 'el trabajo largo: (2120 − 720) × 1,9');
  assert.match(pr.__job_measured || '', /1450/);
  assert.match(pr.__job_measured || '', /2650/);
  assert.match(pr.__job_measured || '', /15964/, 'la nota cita las corridas de donde salen los números');
});

test('Shard_Measured_BadFolderOrNoRule_ExitsTwo — sin carpeta, sin regla o sin los números medidos: sale 2, sin repartir por peso', () => {
  const dir = splitLab();
  const names = ['a-slow.test.sh', 'b-fast.test.js'];
  const listArgs = ['--skills', '/S', '--scripts', '/R'];
  for (const command of [['plan', '--of', '1'], ['list', '--shard', '1', '--of', '1', ...listArgs], ['jobs', '--max', '2'], ['long', '--of', '1']]) {
    refuses(run([...command, ...splitArgs(dir, names, path.join(dir, 'no-existe'))]), /--measured/, `${command[0]}: una carpeta que no existe`);
    refuses(run([...command, ...splitArgs(dir, names, path.join(dir, 'suites.json'))]), /--measured/, `${command[0]}: un archivo en vez de carpeta`);
    refuses(run([...command, ...splitArgs(dir, names, null), '--measured']), /--measured/, `${command[0]}: --measured sin carpeta`);
  }
  const times = timesDir(dir, [passes(3, { 'a-slow.test.sh': 10 })]);
  const { suite_cap: _cap, ...noCap } = SPLIT_SET;
  const noRule = splitLab({ ...noCap, suite_cap: { factor: 2, floor: 180 } });
  refuses(run(['plan', '--of', '1', ...splitArgs(noRule, names, times)]), /suite_cap\.measured/, 'un juego sin la regla de los topes medidos');
  refuses(run(['plan', '--of', '1', ...splitArgs(splitLab(noCap), names, times)]), /suite_cap\.measured/, 'un juego sin suite_cap');
  const { job_budget_measured: _b, job_deadline_measured: _d, ...noNumbers } = SPLIT_SET;
  refuses(run(['jobs', '--max', '2', ...splitArgs(splitLab(noNumbers), names, times)]), /job_budget_measured/, 'jobs sin lo medido que entra en un trabajo');
  refuses(run(['long', '--of', '1', ...splitArgs(splitLab(noNumbers), names, times)]), /job_deadline_measured/, 'long sin lo medido que entra en 40 min');
  refuses(run(['plan', '--of', '1', ...splitArgs(splitLab({ ...SPLIT_SET, job_budget_measured: 'mucho' }), names, times)]), /job_budget_measured/, 'un número roto frena');
  // un renglón roto y uno de otro origen no cuentan: con ellos, a-slow sigue con 2 pasadas y va por su peso. Si así
  // ninguna suite queda medida, todo va por peso, como sin la opción, y lo dicen los tres: los presupuestos medidos no se
  // comparan con cargas que son todas de peso.
  const bad = timesDir(dir, [[...passes(2, { 'a-slow.test.sh': 500 }), [at(5), { 'a-slow.test.sh': [500] }, 'portable']]],
    { 0: ['{"v":1,"ts":"2026-11-07T10:00:00.000Z","suites":'] });
  const NONE = /con --measured, ninguna suite junta 3 pasadas medidas en Azure: todo por peso/;
  const r = run(['plan', '--of', '1', ...splitArgs(dir, ['a-slow.test.sh'], bad)]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /total: 1 suite\(s\) · ~151 s \(3 min\) · 0 sin peso medido/, 'la línea de siempre, con su peso de pr');
  assert.match(r.out, NONE);
  const jobs = run(['jobs', '--max', '2', ...splitArgs(dir, ['a-slow.test.sh', 'b-fast.test.js'], bad)]);
  assert.match(jobs.err, /~153 s de peso · 60 s por trabajo/, 'el presupuesto de peso, no el medido');
  assert.match(jobs.err, NONE);
  const long = run(['long', '--of', '2', ...splitArgs(dir, ['a-slow.test.sh', 'b-fast.test.js'], bad)]);
  assert.match(long.err, /s de peso por trabajo y en uno de 40 min entran ~80/, 'el plazo de peso, no el medido');
  assert.match(long.err, NONE);
});

test('Shard_WithoutMeasured_SameBytesAsBefore — sin --measured, list, plan, merge, jobs y long dicen lo de siempre', () => {
  // La salida de antes, escrita a mano, con un juego que ya trae los números medidos: sin la opción no se usan.
  const dir = splitLab();
  const files = ['--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), '--weight-set', 'pr'];
  const roots = ['--skills', '/S/skills', '--scripts', '/R/scripts'];
  const one = run(['list', '--shard', '1', '--of', '2', ...roots, ...files]);
  const two = run(['list', '--shard', '2', '--of', '2', ...roots, ...files]);
  assert.strictEqual(one.out, '/R/scripts/tests/a-slow.test.sh\n');
  assert.strictEqual(two.out, '/R/scripts/tests/b-fast.test.js\n/S/skills/tycon-pipeline/scripts/tests/c-skill.test.js\n/R/scripts/tests/d-medium.test.sh\n'
    + '/R/scripts/tests/e-fast.test.js\n/R/scripts/tests/f-new-without-weight.test.js\n/R/scripts/tests/g-weekly.test.sh\n');
  assert.strictEqual(run(['plan', '--of', '2', ...files]).out, 'trabajo 1 de 2: 1 suite(s) · ~151 s (3 min)\ntrabajo 2 de 2: 6 suite(s) · ~96 s (2 min)\n'
    + 'total: 7 suite(s) · ~247 s (4 min) · 3 sin peso medido (2 s cada una por defecto)\n');
  const jobs = run(['jobs', '--max', '3', ...files]);
  assert.strictEqual(jobs.out, '3\n');
  assert.strictEqual(jobs.err, 'suites: 3 trabajo(s) de un máximo de 3 · ~247 s de peso · 60 s por trabajo\n');
  const long = run(['long', '--of', '2', ...files]);
  assert.strictEqual(long.out, 'si\n');
  assert.strictEqual(long.err, 'suites: ~124 s de peso por trabajo y en uno de 40 min entran ~80: van los trabajos largos (hacen falta ~62 min)\n');
  const pr = ['--weight-set', 'pr'];
  for (const i of [1, 2]) artifact(dir, i, 2, { only: pr });
  const m = merge(dir, 2, pr);
  assert.strictEqual(m.out, 'trabajo 1 de 2: terminó · 1 ejecución(es) · 0 en rojo o ausente(s)\ntrabajo 2 de 2: terminó · 6 ejecución(es) · 0 en rojo o ausente(s)\n');
  assert.strictEqual(m.err, '');
});

// 🔴 Falla con: la suite del árbol privado cortada de noche a los 180 s cuando tarda 150 (su peso anotado era 33).
// La del árbol privado va hoy por partes (en Windows pasaba del tope de 900 s): la prueba mira el mismo caso con otra suite
// real de peso medido largo, la del examen periódico (103 s).
test('SuitesShardCaps_TestGatePrivateTree_UsesMeasuredWeight @story-8.268 @ac-5', () => {
  const name = 'periodic-exam.test.js';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-shard-'));
  labs.push(dir);
  const caps = run(['caps', '--only', onlyFile(dir, [name]), '--suites', REAL_SUITES, '--weights', REAL_WEIGHTS]);
  assert.strictEqual(caps.code, 0, caps.err);
  assert.deepStrictEqual(caps.lines, [`${name}\t206`], 'el doble de lo medido (103 s), por encima del piso de 180');
  const seen = [];
  for (let i = 1; i <= 4; i += 1) {
    const r = run(['list', '--shard', String(i), '--of', '4', '--skills', '/S/skills', '--scripts', '/R/scripts', '--suites', REAL_SUITES, '--weights', REAL_WEIGHTS]);
    assert.strictEqual(r.code, 0, `trabajo ${i} de 4: ${r.err}`);
    seen.push(...r.lines.filter((l) => l.endsWith(`/${name}`)).map(() => i));
  }
  assert.strictEqual(seen.length, 1, `la suite va en exactamente un trabajo del reparto de la noche: ${JSON.stringify(seen)}`);
});

// ── el trabajo del banco también lleva suites (`--bench-load`) ─────────────────────────────────────────────────────
// Con dos carriles en la organización, el banco y dos trabajos de suites son tres pedidos y la segunda pata espera
// carril. Con `--bench-load <segundos>` el trabajo del banco entra al reparto
// cargado de entrada (`bench_rate` × (los segundos del banco + los topes de las exclusivas)) y nunca pasa `job_deadline`.
// Laboratorio: exclusivas a-slow (tope propio 10) y e-fast (5): 15 s de topes; comunes d-medium 40, g-weekly 30,
// c-skill 20, b-fast 3 y f-new 3 (96 s); bench_rate 1, job_budget 60, job_deadline 120.
const BENCH_SET = { default: 3, job_budget: 60, job_deadline: 120, bench_rate: 1,
  suite_cap: { factor: 1, floor: 1, per_suite: { 'a-slow.test.sh': 10, 'e-fast.test.js': 5 } } };
const benchLab = (set = BENCH_SET, suites = EXCL_SUITES) => lab({ suites, weights: { ...LAB_WEIGHTS, pr: set } });
const benchArgs = (dir, seconds, extra = []) => ['--weight-set', 'pr', ...APART, ...(seconds === null ? [] : ['--bench-load', String(seconds)]),
  '--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), ...extra];
const benchList = (dir, shard, of, seconds, extra = []) => run(['list', '--shard', String(shard), '--of', String(of), '--skills', '/S/skills', '--scripts', '/R/scripts', ...benchArgs(dir, seconds, extra)]);

test('T49 SuitesShard_BenchLoad_BenchJobTakesSuitesExclusivesFirst — el del banco lleva comunes, la unión es la lista y ninguna corre dos veces', () => {
  const dir = benchLab();
  for (const seconds of [0, 30, 100]) {
    for (const of of [1, 2]) {
      const seen = [];
      for (let i = 1; i <= of; i += 1) {
        const r = benchList(dir, i, of, seconds);
        assert.strictEqual(r.code, 0, `banco ${seconds} s, trabajo ${i} de ${of}: ${r.err}`);
        assert.ok(r.lines.length > 0, `banco ${seconds} s, trabajo ${i} de ${of}: ningún trabajo de suites queda vacío`);
        seen.push(...names(r));
      }
      const bench = benchList(dir, 'bench', of, seconds);
      assert.strictEqual(bench.code, 0, bench.err);
      assert.deepStrictEqual(names(bench).slice(0, 2), EXCL, 'primero las que corren solas, en el orden de suites.json');
      assert.deepStrictEqual([...seen, ...names(bench)].sort(), [...ALL].sort(), `banco ${seconds} s, ${of} trabajo(s): la lista entera, ninguna dos veces`);
    }
  }
  // banco en 0 (el cambio no lo corre): arranca con los 15 s de topes y se lleva g-weekly, b-fast y f-new (51 contra 60)
  assert.deepStrictEqual(names(benchList(dir, 'bench', 1, 0)), [...EXCL, 'b-fast.test.js', 'f-new-without-weight.test.js', 'g-weekly.test.sh']);
  assert.deepStrictEqual(names(benchList(dir, 1, 1, 0)), ['c-skill.test.js', 'd-medium.test.sh']);
  // banco en 30: arranca con 45 y se lleva c-skill y las dos livianas (71 contra 70)
  assert.deepStrictEqual(names(benchList(dir, 1, 1, 30)), ['d-medium.test.sh', 'g-weekly.test.sh']);
  // banco en 100: arranca con 115, más que cualquier trabajo de suites: no se lleva ninguna común
  assert.deepStrictEqual(names(benchList(dir, 'bench', 1, 100)), EXCL);
});

test('T49 SuitesShard_BenchLoad_NeverPassesItsDeadline — el trabajo del banco no pasa lo que entra en 40 min, aunque sea el más liviano', () => {
  // d-medium pesa 200: el trabajo de suites queda muy cargado, pero el del banco (115 de entrada, plazo 120) sólo
  // puede llevar las que entran en 5 s: b-fast y una más de 3 no (3 + 3 = 6 > 5).
  const dir = benchLab({ ...BENCH_SET, weights: { 'd-medium.test.sh': 200 } });
  const bench = benchList(dir, 'bench', 1, 100);
  assert.deepStrictEqual(names(bench), [...EXCL, 'b-fast.test.js'], 'una liviana entra; c-skill (20), g-weekly (30) ni la segunda de 3 no');
  const plan = run(['plan', '--of', '1', ...benchArgs(dir, 100)]);
  assert.strictEqual(plan.code, 0, plan.err);
  assert.match(plan.out, /trabajo del banco: 2 suite\(s\) que corren solas y 1 del reparto \(~3 s\) · arranca cargado con ~115 \(el banco, 100 s, y los topes de las que corren solas, 15 s\) · lleva hasta ~120/, plan.out);
  assert.match(plan.out, /trabajo 1 de 1: 4 suite\(s\) · ~253 s/, '200 + 30 + 20 + 3');
  // `long` mira el trabajo de suites más cargado contra el plazo: 253 > 120, van los largos
  const long = run(['long', '--of', '1', ...benchArgs(dir, 100)]);
  assert.strictEqual(long.out, 'si\n', long.err);
  assert.match(long.err, /~253 s de peso en el trabajo de suites más cargado \(el del banco se lleva ~3\)/);
});

test('T49 SuitesShard_BenchLoad_JobsCountsWhatTheBenchJobCarries — pide 1 trabajo de suites donde antes pedía 2', () => {
  const dir = benchLab();
  const jobs = (seconds) => run(['jobs', '--max', '3', ...benchArgs(dir, seconds)]);
  // sin la opción: 96 s de comunes / 60 → 2
  assert.strictEqual(jobs(null).out, '2\n');
  // banco en 0: arranca con 15 y entran 105 más en su plazo: los 96 caben, 1 trabajo de suites
  const light = jobs(0);
  assert.strictEqual(light.out, '1\n', light.err);
  assert.match(light.err, /el trabajo del banco arranca con ~15 y lleva ~105 más del reparto/);
  // banco en 100: arranca con 115, le quedan 5: los trabajos de suites llevan 91 → 2, como antes
  assert.strictEqual(jobs(100).out, '2\n');
  // banco más pesado que su plazo: no lleva nada, y nunca se piden MENOS trabajos que sin la opción
  assert.strictEqual(jobs(500).out, '2\n');
  const over = run(['long', '--of', '2', ...benchArgs(dir, 500)]);
  assert.match(over.err, /el trabajo del banco ya arranca con ~515, más de lo que entra en él/, 'lo dice');
});

test('T49 SuitesShard_BenchLoad_MergeExpectsWhatTheBenchJobRan — el veredicto junta las comunes del banco, y sin lo suyo son no medidas', () => {
  const dir = benchLab();
  const opts = ['--weight-set', 'pr', ...APART, '--bench-load', '0'];
  artifact(dir, 1, 1, { only: opts });
  artifact(dir, 'bench', 1, { only: opts });
  let m = merge(dir, 1, opts);
  assert.strictEqual(m.code, 0, m.err);
  assert.deepStrictEqual([...m.ran].sort(), [...ALL].sort(), 'corrieron todas');
  assert.deepStrictEqual(m.failures, []);
  assert.match(m.out, /trabajo del banco: terminó · 5 ejecución\(es\)/);
  // el del banco no publicó: sus exclusivas Y sus comunes son no medidas, nunca verdes
  fs.rmSync(path.join(dir, 'artifacts', 'suites-shard-bench-a1'), { recursive: true, force: true });
  m = merge(dir, 1, opts);
  assert.deepStrictEqual([...m.failures].sort(), [...EXCL, 'b-fast.test.js', 'f-new-without-weight.test.js', 'g-weekly.test.sh'].map((n) => `${n}(no-medida)`).sort());
  // merge sin la opción espera otro reparto: las comunes del banco no estaban en el trabajo 1, así que no le cree
  artifact(dir, 'bench', 1, { only: opts });
  m = merge(dir, 1, ['--weight-set', 'pr', ...APART]);
  assert.ok(m.failures.some((f) => f.endsWith('(no-medida)')), `con otro reparto lo publicado no cuadra: ${m.failures}`);
});

test('T49 SuitesShard_BenchLoad_NothingForTheBenchJob_Exits3 — sin exclusivas y sin comunes que le toquen, el del banco sale 3', () => {
  const dir = benchLab(BENCH_SET, LAB_SUITES);
  const r = benchList(dir, 'bench', 1, 500);
  assert.strictEqual(r.code, 3, `sale 3 (salió ${r.code}) ${r.err}`);
  assert.strictEqual(r.out, '');
  assert.match(r.err, /ninguna común le tocó/);
  for (const i of [1]) artifact(dir, i, 1, { only: ['--weight-set', 'pr', ...APART, '--bench-load', '500'] });
  const m = merge(dir, 1, ['--weight-set', 'pr', ...APART, '--bench-load', '500']);
  assert.deepStrictEqual(m.failures, [], 'el veredicto no espera nada del banco');
  assert.doesNotMatch(m.out, /trabajo del banco/);
});

test('T49 SuitesShard_BenchLoad_Measured_UsesTheMeasuredRate — con --measured, la carga sale de bench_rate_measured y el plazo medido', () => {
  const dir = benchLab({ ...BENCH_SET, bench_rate_measured: 2, job_budget_measured: 60, job_deadline_measured: 300,
    suite_cap: { ...BENCH_SET.suite_cap, measured: MEASURED_RULE } });
  const times = timesDir(dir, [passes(3, { 'd-medium.test.sh': 50, 'g-weekly.test.sh': 30 })]);
  const plan = run(['plan', '--of', '1', ...benchArgs(dir, 10, ['--measured', times])]);
  assert.strictEqual(plan.code, 0, plan.err);
  assert.match(plan.out, /arranca cargado con ~50 \(el banco, 10 s, y los topes de las que corren solas, 15 s\) · lleva hasta ~300/, '2 × (10 + 15)');
  const noRate = benchLab({ ...BENCH_SET, job_deadline_measured: 300, suite_cap: { ...BENCH_SET.suite_cap, measured: MEASURED_RULE } });
  const t2 = timesDir(noRate, [passes(3, { 'd-medium.test.sh': 50 })]);
  refuses(run(['plan', '--of', '1', ...benchArgs(noRate, 10, ['--measured', t2])]), /bench_rate_measured/, 'sin el número medido no se adivina');
});

test('T49 SuitesShard_BenchLoad_BadRequests_Exit2 — sin exclusive-apart, un número malo o sin los números del juego: sale 2, sin lista', () => {
  const dir = benchLab();
  const files = ['--suites', path.join(dir, 'suites.json'), '--weights', path.join(dir, 'weights.json'), '--weight-set', 'pr'];
  refuses(run(['plan', '--of', '1', ...files, '--bench-load', '600']), /--bench-load va sólo con --exclusive-apart/, 'sin --exclusive-apart');
  for (const bad of ['x', '-1', '1e3', '']) refuses(run(['plan', '--of', '1', ...files, ...APART, '--bench-load', bad]), /--bench-load tiene que ser/, `«${bad}»`);
  refuses(run(['plan', '--of', '1', ...files, ...APART, '--bench-load']), /--bench-load tiene que ser/, 'sin número');
  const { bench_rate: _r, ...noRate } = BENCH_SET;
  refuses(run(['list', '--shard', 'bench', '--of', '1', '--skills', '/S', '--scripts', '/R', ...benchArgs(benchLab(noRate), 0)]), /bench_rate/, 'sin bench_rate');
  const { job_deadline: _d, ...noDeadline } = BENCH_SET;
  refuses(run(['jobs', '--max', '2', ...benchArgs(benchLab(noDeadline), 0)]), /job_deadline/, 'sin el plazo');
  const { suite_cap: _c, ...noCap } = BENCH_SET;
  refuses(run(['merge', '--of', '1', '--artifacts', dir, '--out', path.join(dir, 'm'), ...benchArgs(benchLab(noCap), 0)]), /suite_cap/, 'sin topes');
  refuses(run(['plan', '--of', '1', ...benchArgs(benchLab({ ...BENCH_SET, bench_rate: 0 }), 0)]), /bench_rate/, 'bench_rate en 0');
});

test('T49 SuitesShard_BenchLoad_WithoutTheOption_SameBytes — sin la opción, el juego con bench_rate dice lo de siempre', () => {
  const { bench_rate: _r, ...plain } = BENCH_SET;
  const a = benchLab(); const b = benchLab(plain);
  for (const args of [['plan', '--of', '2'], ['jobs', '--max', '3'], ['long', '--of', '2'], ['list', '--shard', 'bench', '--of', '2', '--skills', '/S', '--scripts', '/R'],
    ['list', '--shard', '1', '--of', '2', '--skills', '/S', '--scripts', '/R']]) {
    const x = run([...args, ...benchArgs(a, null)]); const y = run([...args, ...benchArgs(b, null)]);
    assert.strictEqual(x.out, y.out, args.join(' '));
    assert.strictEqual(x.err.replace(a, b), y.err, args.join(' '));
  }
});

test('T49 SuitesWeights_PrSetHasBenchRates — el juego pr trae cuánto reparto hace un segundo de reloj, y de dónde sale; la lista real reparte con el banco', () => {
  const pr = JSON.parse(fs.readFileSync(REAL_WEIGHTS, 'utf8')).pr;
  assert.ok(pr.bench_rate > 0 && pr.bench_rate_measured > 0, 'los dos números');
  assert.match(pr.__bench_rate, /1,9/, 'con su origen');
  const r = run(['plan', '--of', '1', '--weight-set', 'pr', ...APART, '--bench-load', '600', '--suites', REAL_SUITES, '--weights', REAL_WEIGHTS]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /trabajo del banco: \d+ suite\(s\) que corren solas y \d+ del reparto/);
});
