'use strict';
/**
 * shadow-mode.test.js — el modo sombra para frenos nuevos (T-543): un freno o una regla nueva que no es de seguridad
 * arranca anotando lo que habría frenado, sin frenar, y con fecha de salida. Al vencer no cambia nada solo: decide una
 * persona (la propuesta que aprobó el dueño el 5/12/2026).
 *
 * Lo que no se puede perder:
 *   · se declara en el perfil del equipo (`team-repos.json → shadow.rules`), con fecha de salida a 30 días como mucho
 *     (60 con la única prórroga); una entrada mal escrita no vale, y la regla frena;
 *   · en sombra, el freno no frena: anota `sombra` en frenos.jsonl (sin el texto del comando) y guarda el texto en la
 *     muestra local, hasta 20 por regla;
 *   · vencida, sigue en sombra y lo dice: nunca pasa a frenar sola;
 *   · seguridad, producción y firmas no entran nunca en sombra, aunque el perfil las nombre; tampoco un freno que ya
 *     frenaba antes de la sombra (la sombra no afloja nada);
 *   · un freno nuevo del registro de frenos sin soporte de sombra ni lugar en los excluidos frena la prueba;
 *   · el informe cuenta, por regla, cuántas veces habría frenado, en cuántas sesiones, y si venció.
 *
 * Todo corre con una casa y un árbol temporales: nada lee ni escribe la casa real.
 *
 * Correr: node --test scripts/tests/shadow-mode.test.js < /dev/null
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', 'lib');
const SM = require(path.join(LIB, 'shadow-mode.js'));
const GR = require(path.join(LIB, 'guard-record.js'));
const TR = require(path.join(LIB, 'team-repos.js'));
const STATE = (home) => require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home);

// un freno nuevo, sólo de la prueba, que sabe estar en sombra
const NUEVO = 'demo-guard-t543';
GR.FRENOS[NUEVO] = { reglas: ['demo-rule'], veredictos: ['bloqueo', 'paso'], sombra: true };

const AHORA = Date.parse('2026-12-10T12:00:00Z');
const repo = (r) => ({ platform: 'github', org: 'o', repo: r });
const BASE = { version: 1, public: repo('pub'), profile: repo('prof'), operations: repo('ops') };
const ENTRADA = { guard: NUEVO, rule: 'demo-rule', from: '2026-12-05', until: '2027-01-04', decides: 'el dueño del arnés', why: 'regla nueva de estilo' };

function lab(t, shadow) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-mode-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const home = path.join(d, 'home');
  const tree = path.join(d, 'tree');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(tree, { recursive: true });
  if (shadow !== undefined) fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ ...BASE, ...(shadow === null ? {} : { shadow }) }));
  const frenos = () => { try { return fs.readFileSync(path.join(STATE(home), 'frenos.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch (_) { return []; } };
  const muestras = () => { try { return fs.readFileSync(path.join(STATE(home), 'shadow-samples.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch (_) { return []; } };
  return { home, tree, frenos, muestras };
}

const frena = (l, extra = {}) => SM.blocks({ guard: NUEVO, rule: 'demo-rule', cmd: 'git hacer-algo secreto-123', session: 'ses-1', home: l.home, tree: l.tree, now: AHORA, ...extra });

test('T1 Shadow_DeclaredNewRule_RecordsWithoutBlocking @T-543 — en sombra no frena: anota «sombra» sin el comando y guarda la muestra local', (t) => {
  const l = lab(t, { rules: [ENTRADA] });
  assert.strictEqual(frena(l), false, 'en sombra el freno deja pasar');
  const [linea] = l.frenos();
  assert.strictEqual(linea.freno, NUEVO);
  assert.strictEqual(linea.regla, 'demo-rule');
  assert.strictEqual(linea.veredicto, 'sombra');
  assert.strictEqual(linea.sesion, 'ses-1');
  assert.doesNotMatch(JSON.stringify(linea), /secreto-123/, 'la línea que sube al buzón no lleva el comando');
  assert.match(l.muestras()[0].text, /secreto-123/, 'la muestra local sí, para juzgarla');
  // la muestra tiene tope: 20 por regla
  for (let i = 0; i < 25; i++) frena(l);
  assert.strictEqual(l.muestras().length, 20);
  assert.strictEqual(l.frenos().length, 26, 'el registro anota todas');
});

test('T2 Shadow_NotDeclaredOrUnreadable_Blocks @T-543 — sin entrada, sin perfil o con la entrada mal escrita, la regla frena y no anota sombra', (t) => {
  assert.strictEqual(frena(lab(t, null)), true, 'sin la sección');
  assert.strictEqual(frena(lab(t)), true, 'sin perfil');
  const roto = lab(t);
  fs.writeFileSync(path.join(roto.tree, 'team-repos.json'), '{ no es json');
  assert.strictEqual(frena(roto), true, 'perfil ilegible');
  // más de 30 días sin prórroga, sin fecha de salida o sin quién decide: no vale
  for (const mala of [{ ...ENTRADA, until: '2027-01-20' }, { ...ENTRADA, until: undefined }, { ...ENTRADA, decides: '' }]) {
    const l = lab(t, { rules: [mala] });
    assert.strictEqual(frena(l), true, JSON.stringify(mala));
    assert.strictEqual(l.frenos().length, 0);
  }
  // con la única prórroga, hasta 60 días
  assert.strictEqual(frena(lab(t, { rules: [{ ...ENTRADA, until: '2027-01-20', extended: true }] })), false);
  assert.strictEqual(frena(lab(t, { rules: [{ ...ENTRADA, until: '2027-02-10', extended: true }] })), true);
});

test('T3 Shadow_ExcludedOrExisting_AlwaysBlocks @T-543 — seguridad, producción, firmas y los frenos de antes no entran en sombra aunque el perfil los nombre', () => {
  for (const [guard, rule] of [['safety-guard', 'GIT-C6'], ['prod-access-guard', 'produccion'], ['public-push-guard', 'finding'],
    ['on-frontmatter-write', 'exencion-nueva'], ['pr-sin-auto-complete', 'sin-auto-complete'], ['spanish-names', 'new-spanish-name']]) {
    const d = SM.decide({ guard, rule, entries: [{ ...ENTRADA, guard, rule }], now: AHORA });
    assert.strictEqual(d.shadow, false, `${guard}/${rule}`);
    assert.match(d.reason, /seguridad|producción|firma|ya frenaba/, d.reason);
  }
});

test('T4 Shadow_Expired_StaysInShadowAndSaysSo @T-543 — vencida no pasa a frenar sola: sigue en sombra y pide la decisión', (t) => {
  const l = lab(t, { rules: [ENTRADA] });
  const despues = Date.parse('2027-01-10T12:00:00Z');
  const d = SM.decide({ guard: NUEVO, rule: 'demo-rule', tree: l.tree, now: despues });
  assert.strictEqual(d.shadow, true);
  assert.strictEqual(d.expired, true);
  assert.strictEqual(frena(l, { now: despues }), false);
  const [ficha] = SM.report({ home: l.home, tree: l.tree, now: despues });
  assert.strictEqual(ficha.expired, true);
  assert.match(SM.reportText([ficha]), /[Vv]enció.*decide el dueño del arnés.*frenar, retirar o prorrogar una vez/);
});

test('T5 Shadow_ProfileSection_Validated @T-543 — el perfil valida la sección: una entrada mala se dice y la sección no se usa', () => {
  const ok = TR.parse(JSON.stringify({ ...BASE, shadow: { rules: [ENTRADA] } }));
  assert.ok(ok.ok, JSON.stringify(ok.problems));
  assert.deepStrictEqual(ok.data.shadow.rules[0].guard, NUEVO);
  assert.strictEqual(ok.sectionProblems, undefined);
  const mal = TR.parse(JSON.stringify({ ...BASE, shadow: { rules: [{ ...ENTRADA, until: '2027-03-01', color: 'rojo' }] } }));
  assert.ok(mal.ok, 'el archivo sigue valiendo');
  assert.strictEqual(mal.data.shadow, undefined, 'la sección mala no se usa');
  const msgs = mal.sectionProblems.shadow.map((p) => `${p.path}: ${p.message}`).join('\n');
  assert.match(msgs, /shadow\.rules\.0\.until: .*30 días/);
  assert.match(msgs, /shadow\.rules\.0\.color: clave desconocida/);
});

test('T6 Shadow_Report_CountsTimesAndSessions @T-543 — el informe cuenta las veces, las sesiones y la muestra desde la fecha de entrada', (t) => {
  const l = lab(t, { rules: [ENTRADA] });
  frena(l); frena(l); frena(l, { session: 'ses-2' });
  const [ficha] = SM.report({ home: l.home, tree: l.tree, now: AHORA });
  assert.strictEqual(ficha.guard, NUEVO);
  assert.strictEqual(ficha.times, 3);
  assert.strictEqual(ficha.sessions, 2);
  assert.strictEqual(ficha.samples, 3);
  assert.strictEqual(ficha.expired, false);
  assert.strictEqual(ficha.daysLeft, 25);
  assert.match(SM.reportText([ficha]), /habría frenado 3 veces en 2 sesiones/);
});

test('T7 Shadow_NewGuardWithoutShadowSupport_IsCaught @T-543 — un freno nuevo del registro sin soporte de sombra ni lugar en los excluidos no pasa', () => {
  assert.deepStrictEqual(SM.missingShadowSupport(GR.FRENOS), [], 'hoy todos los frenos están en regla');
  const conUnoNuevo = { ...GR.FRENOS, 'otro-freno-nuevo': { reglas: ['x'], veredictos: ['bloqueo'] } };
  assert.deepStrictEqual(SM.missingShadowSupport(conUnoNuevo), ['otro-freno-nuevo']);
});

// ── El reglamento de los frenos (decisión 91): la tabla scripts/lib/command-rules.json y `answer` ────────────────────
const RAIZ = path.join(__dirname, '..', '..');
const TABLA = JSON.parse(fs.readFileSync(SM.RULES_FILE, 'utf8')).rules;
// el código de cada freno, donde viven hoy los textos de sus reglas sin conectar
const CODIGO = {
  'safety-guard': ['scripts/hooks/safety-guard-pre.sh'],
  'test-scope-guard': ['scripts/hooks/test-scope-guard-pre.sh', 'scripts/lib/test-scope.js', 'scripts/lib/pass-open-tests.js', 'scripts/lib/test-output-cut.js'],
  'on-pre-commit': ['skills/tycon-pipeline/scripts/on-pre-commit.js', 'skills/tycon-pipeline/scripts/lib/shared-clone-rule.js'],
};
const fuente = (guard) => CODIGO[guard].map((f) => fs.readFileSync(path.join(RAIZ, f), 'utf8'))
  .join('\n').replace(/(['"`])\s*\+\s*(['"`])/g, ''); // dos textos de JavaScript pegados con `+` se leen como uno
const SEGURIDAD = ['borrados', 'secretos', 'git'];

test('R1 Rules_AnswerPicksTheCellOfTheRead @decision-91 — leyó, se cayó o falta: cada lectura elige su celda, y la forma de PowerShell sus textos', () => {
  const table = [{ fact: 'f', rule: 'FS-C9', answer: 'stop', failed: 'pass', missing: 'warn', why: 'en bash {detail}', next: 'n {dir} y {otro}',
    powershell: { why: 'en ps', next: 'np' } }];
  assert.deepStrictEqual(SM.answer({ fact: 'f', detail: 'x' }, { table }), { answer: 'stop', rule: 'FS-C9', why: 'en bash x', next: 'n {dir} y {otro}', sign: null });
  assert.strictEqual(SM.answer({ fact: 'f', read: 'failed' }, { table }).answer, 'pass');
  assert.strictEqual(SM.answer({ fact: 'f', read: 'missing' }, { table }).answer, 'warn');
  const ps = SM.answer({ fact: 'f', form: 'powershell' }, { table });
  assert.deepStrictEqual([ps.why, ps.next], ['en ps', 'np']);
  assert.strictEqual(SM.answer({ fact: 'f', detail: { dir: '/r' } }, { table }).next, 'n /r y {otro}', 'un detalle con nombres llena cada uno');
});

test('R2 Rules_WhatItCannotAnswer_Stops @decision-91 — un hecho que no está, una lectura rara, una celda «text», la tabla rota o ausente: stop sin regla', (t) => {
  const table = [{ fact: 'f', rule: 'SQL-C9', answer: 'stop', failed: 'text', missing: 'text', why: 'w', next: 'n' }];
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-91-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, 'rota.json'), '{');
  fs.writeFileSync(path.join(d, 'sin-lista.json'), '{"rules":3}');
  for (const [que, r] of [
    ['hecho desconocido', SM.answer({ fact: 'otro' }, { table })],
    ['lectura rara', SM.answer({ fact: 'f', read: 'quizás' }, { table })],
    ['celda «text»', SM.answer({ fact: 'f', read: 'failed' }, { table })],
    ['celda que no es una respuesta', SM.answer({ fact: 'f' }, { table: [{ ...table[0], answer: 'frena' }] })],
    ['tabla ausente', SM.answer({ fact: 'deletes-root' }, { file: path.join(d, 'no-existe.json') })],
    ['tabla rota', SM.answer({ fact: 'deletes-root' }, { file: path.join(d, 'rota.json') })],
    ['tabla sin la lista', SM.answer({ fact: 'deletes-root' }, { file: path.join(d, 'sin-lista.json') })],
  ]) {
    assert.strictEqual(r.answer, 'stop', que);
    assert.strictEqual(r.rule, '', `${que}: sin regla, quien pregunta frena con su cartel corto`);
    assert.ok(r.why, que);
  }
});

test('R3 Rules_TableShape @decision-91 — cada fila: hecho único, familia, freno, regla, las tres celdas y sus textos', () => {
  const vistos = new Set();
  for (const r of TABLA) {
    assert.ok(/^[a-z0-9-]+$/.test(r.fact) && !vistos.has(r.fact), `hecho «${r.fact}»: en inglés y una sola vez`);
    vistos.add(r.fact);
    assert.ok(['borrados', 'secretos', 'git', 'pruebas', 'git-al-guardar'].includes(r.family), `${r.fact}: familia`);
    assert.ok(CODIGO[r.guard], `${r.fact}: freno conocido`);
    assert.ok(r.rule, `${r.fact}: regla`);
    for (const c of ['answer', 'failed', 'missing']) assert.ok(['pass', 'warn', 'ask', 'stop', 'text'].includes(r[c]), `${r.fact}: ${c}`);
    assert.ok(['pass', 'warn', 'ask', 'stop'].includes(r.answer), `${r.fact}: leyendo, la tabla contesta`);
    assert.strictEqual(r.failed === 'text', r.missing === 'text', `${r.fact}: «text» es de un lector que ve el hecho, en las dos celdas`);
    assert.ok(typeof r.why === 'string' && r.why && typeof r.next === 'string', `${r.fact}: textos`);
  }
});

test('R4 Rules_SecurityNeverShadow @decision-91 — la columna de la sombra dice lo que decide el modo sombra, y answer() no carga el perfil', () => {
  const delCodigo = new Set(SM.IN_CODE.map((e) => `${e.guard}/${e.rule}`));
  for (const r of TABLA) {
    const nunca = SM.decide({ guard: r.guard, rule: r.rule, entries: [{ guard: r.guard, rule: r.rule, from: '2026-01-01', until: '2999-01-01', decides: 'x' }] }).shadow === false;
    const esperado = nunca ? 'never' : delCodigo.has(`${r.guard}/${r.rule}`) ? 'code' : 'profile';
    assert.strictEqual(r.shadow, esperado, `${r.fact}: la sombra`);
    if (SEGURIDAD.includes(r.family)) assert.strictEqual(r.shadow, 'never', `${r.fact}: seguridad no entra en sombra`);
  }
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, ['-e', `const sm=require(${JSON.stringify(path.join(LIB, 'shadow-mode.js'))}); sm.answer({fact:'deletes-root'});
    process.stdout.write(String(Object.keys(require.cache).some((k)=>/team-repos\\.js$|guard-record\\.js$/.test(k))))`], { encoding: 'utf8' });
  assert.strictEqual(r.stdout, 'false', `answer() no lee el perfil ni anota: ${r.stderr}`);
});

// Hasta que el registro de frenos acepte avisar o dejar pasar en estas familias (#3347), aflojar un renglón no dejaría
// rastro: la tabla dice lo de hoy.
test('R5 Rules_SecurityRowsAsToday @decision-91 — borrados, secretos y git contestan lo mismo que hoy, celda por celda', () => {
  const HOY = {
    'sudo-rm': 'stop stop stop', 'deletes-root': 'stop stop stop', 'deletes-home': 'stop stop stop', 'deletes-cwd': 'stop stop stop', 'chmod-777': 'stop stop stop',
    'drop-database': 'stop stop stop', 'drop-database-runs': 'stop text text', 'drop-table': 'stop stop stop', 'drop-table-runs': 'stop text text',
    'reads-ssh-keys': 'stop stop stop', 'reads-env': 'stop stop stop',
    'force-push-protected': 'stop text text', 'skips-hooks': 'stop text text', 'skips-hooks-in-text': 'stop text text', 'skips-hooks-short': 'stop text text',
    'skips-hooks-path': 'stop text text', 'cleans-ignored': 'stop text text', 'adds-all-in-skills-tree': 'stop stop stop', 'adds-all-without-helper': 'stop stop stop',
    'adds-all-too-many-folders': 'stop stop stop', 'discards-work': 'stop stop pass', 'discards-work-unread': 'stop stop stop',
  };
  const filas = TABLA.filter((r) => SEGURIDAD.includes(r.family));
  assert.deepStrictEqual(Object.fromEntries(filas.map((r) => [r.fact, `${r.answer} ${r.failed} ${r.missing}`])), HOY);
});

const conectados = (guard) => {
  const src = fuente(guard);
  return new Set(TABLA.filter((r) => r.guard === guard && new RegExp(`(ask_rules |FS_FACT=")${r.fact}(?![\\w-])|fact: '${r.fact}'`).test(src)).map((r) => r.fact));
};

test('R6 Rules_UnconnectedRowsSayWhatTheHookSays @decision-91 — una regla sin conectar tiene en la tabla el texto de su freno', () => {
  const esc = (s) => [s, s.replace(/[\\$"`]/g, (c) => `\\${c}`), s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")];
  for (const guard of Object.keys(CODIGO)) {
    const src = fuente(guard);
    const hechos = conectados(guard);
    for (const r of TABLA.filter((x) => x.guard === guard && !hechos.has(x.fact))) {
      for (const texto of [r.why, r.next, ...(r.powershell ? [r.powershell.why, r.powershell.next] : [])]) {
        for (const pedazo of texto.split(/\{[a-z]+\}/i).filter((p) => p.trim())) {
          assert.ok(esc(pedazo).some((p) => src.includes(p)), `${r.fact}: «${pedazo.slice(0, 80)}» no está en ${CODIGO[guard].join(', ')}`);
        }
      }
    }
  }
});

test('R7 Rules_EveryFactAskedIsInTheTable @decision-91 — cada hecho que pregunta el freno de seguridad está en la tabla, y borrados entero pregunta', () => {
  const src = fuente('safety-guard');
  const preguntados = [...src.matchAll(/ask_rules ([a-z0-9-]+)|FS_FACT="([a-z0-9-]+)"/g)].map((m) => m[1] || m[2]);
  assert.ok(preguntados.length, 'el freno pregunta');
  for (const f of preguntados) assert.ok(TABLA.some((r) => r.fact === f), `«${f}» no está en la tabla: frenaría con el cartel corto`);
  assert.deepStrictEqual([...conectados('safety-guard')].filter((f) => TABLA.find((r) => r.fact === f).family === 'borrados').sort(),
    TABLA.filter((r) => r.family === 'borrados').map((r) => r.fact).sort());
});
