#!/usr/bin/env node
'use strict';
/**
 * gate-read.test.js — las lecturas de JSON de test-gate.sh, juntadas en lib/gate-read.js, dan lo mismo que las de antes.
 *
 * Cada lectura de antes (un `node -e` de una línea por campo, copiadas tal cual en fixtures/gate-read-before.json) corre
 * acá sobre los mismos casos que la de lib/gate-read.js: mismo valor, mismo aviso por stderr y la misma salida cuando el
 * JSON no se deja leer. Las de antes corren en este proceso con un `process` de prueba (mismo código, mismos argumentos);
 * las de ahora, por la línea de comandos, como las llama el portón. Además: el portón lee los valores con `_tg_leer`
 * igual que con `$(…)`, y ya no trae las lecturas sueltas ni pregunta tres veces el marcador.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 *
 * stable-data: lee el reloj a propósito — el marcador de prueba de T9 lleva la hora de ahora para que marker.js no lo dé
 * por abandonado.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { Writable } = require('stream');

const SCRIPTS = path.resolve(__dirname, '..');
const GR = path.join(SCRIPTS, 'lib', 'gate-read.js');
const GATE = path.join(SCRIPTS, 'test-gate.sh');
const ANTES = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'gate-read-before.json'), 'utf8'));

// lo que da `$(…)`: sin los bytes nulos (bash los descarta) y sin los saltos de línea del final
const sinFinales = (s) => String(s).replace(/\0/g, '').replace(/\n+$/, '');
// la salida de node acepta sólo texto o bytes: con otra cosa, `process.stdout.write` tira, como esta
const VALIDA = new Writable({ write(c, e, cb) { cb(); } });

/**
 * Una lectura de antes, en este proceso: su código tal cual, con `process.argv`, la salida, stderr, `process.exit` y la
 * entrada de prueba. Un error que se escapa sale 1, como en node. Devuelve lo que daba `$(…)`, stderr y la salida.
 */
function antes(nombre, args = [], entrada = '') {
  let out = ''; let err = ''; let status = 0;
  const handlers = {};
  const fake = {
    argv: [process.execPath, ...args],
    stdout: { write: (s) => { VALIDA.write(s); out += s; return true; } },
    stderr: { write: (s) => { err += s; return true; } },
    exit: (c) => { status = Number(c) || 0; throw Object.assign(new Error('exit'), { __exit: true }); },
    stdin: { on(ev, f) { handlers[ev] = f; return this; } },
  };
  const consola = { error: (...a) => { err += `${a.join(' ')}\n`; } };
  try {
    // eslint-disable-next-line no-new-func
    new Function('process', 'require', 'console', ANTES[nombre])(fake, require, consola);
    if (handlers.data) { if (entrada) handlers.data(entrada); }
    if (handlers.end) handlers.end();
  } catch (e) { if (!e.__exit) { status = 1; } }
  return { valor: sinFinales(out), err, status };
}

/** La lectura de ahora, por la línea de comandos: los valores (separados por NUL) y stderr. */
function ahora(args, entrada = '') {
  const r = spawnSync(process.execPath, [GR, ...args], { encoding: 'utf8', input: entrada });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout === '' || r.stdout.endsWith('\0'), `cada valor termina en NUL: ${JSON.stringify(r.stdout)}`);
  return { valores: r.stdout === '' ? [] : r.stdout.slice(0, -1).split('\0'), err: r.stderr };
}

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gate-read-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const archivo = (nombre, texto) => { const f = path.join(tmp, nombre); if (texto !== null) fs.writeFileSync(f, texto); return f; };

const RUNNERS = [
  JSON.stringify({ runner: { name: 'pytest', source: 'fabrica', tool: 'python', command: 'python -m pytest --cov', commandWithoutCoverage: 'python -m pytest', results: { path: '{results}/junit.xml' } }, problems: [] }),
  JSON.stringify({ runner: { name: 'go', source: 'organizacion', tool: './gradlew', command: 'go test ./...\n\n' }, problems: ['una', 'dos'] }),
  JSON.stringify({ runner: null, problems: 'texto' }),
  JSON.stringify({ problems: 7 }),
  JSON.stringify({ runner: { name: 0, source: false, tool: null } }),
  '', 'null', 'no es json', '{"runner":{"name":"a b","command":"x\\ny"}}',
];
const CAMPOS_RUNNER = ['name', 'source', 'tool', 'command', 'commandWithoutCoverage', 'results.path'];

test('T1 GateRead_Runner_MismosCamposYAvisos — los campos de la herramienta y sus problemas, como cada `node -e` de antes', () => {
  // 🔴 mutación: leer `j.runner` sin el `|| {}`, o un campo con otro nombre (`tool` por `name`), cambia el valor de un caso
  for (const json of RUNNERS) {
    const n = ahora(['runner', json, '--problems', ...CAMPOS_RUNNER]);
    assert.deepEqual(n.valores, CAMPOS_RUNNER.map((c) => antes('runner_campo', [json, c]).valor), json);
    assert.equal(n.err, antes('runner_problemas', [json]).err, `los problemas de ${json}`);
    // sin --problems no avisa nada
    assert.equal(ahora(['runner', json, 'name']).err, '');
  }
});

test('T2 GateRead_EsperaYBase_MismoValorYMismoAviso — las suites que esperan a main y la base de la corrida', () => {
  // 🔴 mutación: devolver `""` en vez de `"[]"` con una espera ilegible haría que el portón la lea como «hay suites»
  for (const json of ['{"id":null,"suites":[]}', '{"id":"x","suites":["a.test.sh","b c.test.sh"]}', '{"id":"x"}', '', 'null', '{"suites":"raro"}']) {
    assert.deepEqual(ahora(['wait-suites', json]).valores, [antes('espera_suites', [json]).valor], json);
  }
  // 🔴 mutación: perder el aviso de la base ilegible, o cambiar su texto, deja sin decir por qué corren todas
  for (const json of ['{"ref":"abc123","source":"HEAD"}', '{"ref":null,"source":null}', '{}', '', 'null', '{malo', '{"ref":5,"source":7}', '{"ref":{"a":1},"source":["x"]}', '{"ref":true}']) {
    const n = ahora(['base', json, 'corren todas las suites']);
    const ref = antes('base_ref', [json, 'corren todas las suites']);
    assert.deepEqual(n.valores, [ref.valor, antes('base_source', [json]).valor], json);
    assert.equal(n.err, ref.err, `el aviso de ${json}`);
  }
});

test('T3 GateRead_Marcador_UnaLecturaParaTamanoHistoriaYNota — lo que antes eran tres preguntas al marcador', () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'repo-')));
  const nota = (extra) => JSON.stringify({ storyId: '9.1', size: 'liviana', testsSavedNote: [{ repo, storyId: '9.1', at: '2026-01-02T03:04:05Z', ...extra }] }, null, 2);
  const casos = [
    '{}', '', 'null', '{ roto', JSON.stringify({ storyId: '9.1' }, null, 2), JSON.stringify({ size: 'liviana', storyId: 7 }),
    nota({ guardo: 'no', motivo: 'faltó medir' }), nota({ guardo: 'no' }), nota({ guardo: 'si' }), nota({ guardo: 'no', at: 'no es fecha' }),
    nota({ guardo: 'no', repo: '/otro' }), nota({ guardo: 'no', storyId: '9.2' }), JSON.stringify({ storyId: '9.1', testsSavedNote: 'x' }),
  ];
  // 🔴 mutación: leer `size` donde iba `storyId`, o perder el aviso del tamaño ilegible, cambia un caso
  for (const t of casos) {
    const n = ahora(['marker', repo], t);
    const size = antes('marker_size', [], t);
    assert.deepEqual(n.valores, [size.valor, antes('marker_story', [], t).valor, antes('marker_nota', [repo], t).valor], t);
    assert.equal(n.err, size.err, `el aviso de ${t}`);
  }
});

test('T4 GateRead_Decision_CamposYNombres — la decisión sobre lo guardado, leída una vez', () => {
  const casos = [
    JSON.stringify({ mode: 'changed', dir: '/x/y', origen: 'verde', origen_at: '2026-01-01T00:00:00Z', files: ['a.md', 'b c.md'], rerun: [], reason: null,
      reactivadas: [{ raiz: 'arnes', ruta: 'tests/a.test.sh', nombre: 'a.test.sh', motivo: 'm' }, { ruta: 'x' }, null] }),
    JSON.stringify({ mode: 'full', reason: 'no pude decidir (x)' }), JSON.stringify({ mode: 'same', files: 'texto', rerun: ['tests/b.test.sh'], reactivadas: 'no' }),
    '', 'null', 'roto', JSON.stringify({ mode: 0, dir: false }),
    // un byte nulo adentro de un valor: `$(…)` lo descarta y los campos que siguen no se corren
    JSON.stringify({ mode: 'changed', dir: 'a\u0000b', files: ['x\u0000.md', 'y.md'], reason: '\u0000' }),
  ];
  const campos = ['mode', 'dir', 'origen', 'origen_at', 'files', 'rerun', 'reason'];
  // 🔴 mutación: juntar las listas con «, » en vez de «,» cambia lo que recibe `failed-first.js merge --changed`
  for (const json of casos) {
    const n = ahora(['decision', json, ...campos, 'nombres:reactivadas']);
    assert.deepEqual(n.valores, [...campos.map((c) => antes('decision_campo', [json, c]).valor), antes('decision_nombres', [json, 'reactivadas']).valor], json);
  }
});

test('T5 GateRead_FotoYAcotado_DesdeArchivos — la foto del arranque y el resumen acotado, también ilegibles o ausentes', () => {
  const fotos = [archivo('f1.json', '{"tree":"abc"}'), archivo('f2.json', '{"no":"faltó una suite","cambio_durante":true}'), archivo('f3.json', 'roto'),
    archivo('f4.json', 'null'), archivo('no-esta.json', null)];
  // 🔴 mutación: cambiar el texto del motivo, o leer `cambio` en vez de `cambio_durante`, cambia un caso
  for (const f of fotos) {
    assert.deepEqual(ahora(['photo', f]).valores, [antes('foto_no', [f]).valor, antes('foto_cambio', [f]).valor], f);
  }
  const resumenes = [archivo('s1.json', '{"scoped":{"capped":{"max":40,"deferred":3}}}'), archivo('s2.json', '{"scoped":{}}'), archivo('s3.json', '{"scoped":null}'),
    archivo('s4.json', '{}'), archivo('s5.json', 'roto'), archivo('nada.json', null), archivo('s6.json', '{"scoped":true}')];
  // 🔴 mutación: dar «acotó» con un resumen ilegible mostraría el renglón de la completa sin que el corredor haya acotado
  for (const f of resumenes) {
    const a = antes('acoto', [f]);
    assert.deepEqual(ahora(['scoped', f]).valores, [a.status === 0 ? '1' : '', antes('tope', [f]).valor], f);
  }
});

test('T6 GateRead_LeerEnBash_ComoConSubstitucion — `_tg_leer` deja cada valor igual que `$(…)`, con espacios, saltos y vacíos', () => {
  const texto = fs.readFileSync(GATE, 'utf8');
  const def = /^_tg_leer\(\) \{.*\}$/m.exec(texto);
  assert.ok(def, 'test-gate.sh define _tg_leer en una línea');
  // 🔴 mutación: leer sin `-d ''` (por renglón) parte un valor con un salto adentro y corre los demás
  const valores = ['uno', 'con espacios  y\ttab', 'dos\nrenglones', '', '  bordes  ', 'último'];
  // los valores van adentro del guion, entre comillas simples: en Windows, el bash de Git parte en dos un argumento con un
  // salto y sin espacios, porque Node no le pone comillas
  const citados = valores.map((v) => `'${v}'`).join(' ');
  const guion = [
    'set -uo pipefail',
    def[0],
    'f() { local A B C D E F; _tg_leer A B C D E F < <(printf "%s\\0" "$@"); printf "<%s>" "$A" "$B" "$C" "$D" "$E" "$F"; }',
    `f ${citados}`,
    // 🔴 mutación: dar por leído lo que no llegó (menos valores que variables, o nada) deja la decisión con un vacío
    'g() { local X=antes Y=antes; if _tg_leer X Y < <(printf "%s\\0" solo); then echo leyo; else echo falta; fi; }',
    'g',
    'h() { local Z; if _tg_leer Z < <(exit 1); then echo leyo; else echo falta; fi; }',
    'h',
  ].join('\n');
  const r = spawnSync('bash', ['-c', guion], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${valores.map((v) => `<${v}>`).join('')}falta\nfalta\n`);
});

test('T7 GateRead_ElPortonLeeJuntas — test-gate.sh no trae las lecturas sueltas de antes y pregunta el marcador una vez', () => {
  const texto = fs.readFileSync(GATE, 'utf8');
  // 🔴 mutación: dejar una lectura suelta de antes en el portón vuelve a lanzar un node por campo
  for (const [nombre, snippet] of Object.entries(ANTES)) {
    if (nombre.startsWith('__')) continue;
    assert.ok(!texto.includes(snippet), `test-gate.sh todavía trae la lectura suelta «${nombre}»`);
  }
  assert.equal((texto.match(/node "\$MARKER_JS" get\b/g) || []).length, 1, 'el marcador se pregunta una sola vez por corrida');
  for (const lectura of ['runner', 'wait-suites', 'base', 'marker', 'decision', 'photo', 'scoped']) {
    assert.match(texto, new RegExp(`node "\\$GATE_READ" ${lectura}\\b`), `el portón lee «${lectura}» con lib/gate-read.js`);
  }
  assert.match(texto, /^GATE_READ="\$SCRIPT_DIR\/lib\/gate-read\.js"$/m);
});

// ── Sin lib/gate-read.js: el portón no decide con un vacío ─────────────────────────────────────────────────────────
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const DEL_ENTORNO = ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'CLAUDE_CODE_SESSION_ID', 'TYCON_TEST_SCOPE',
  'TYCON_TEST_GATE', 'TYCON_TEST_GATE_COMPANION', 'TYCON_TEST_GATE_PART', 'TYCON_TEST_GATE_MARK', 'TYCON_TEST_GATE_OUT_FILE',
  'TYCON_TEST_GATE_STORY_REPO', 'TYCON_EVIDENCE_DIR', 'TYCON_EVIDENCE_KEY', 'TYCON_EVIDENCE_KEY_FAILED', 'TYCON_COVERAGE_BASE',
  'TYCON_GUIDES_DIR', 'TCG', 'TYCON_COVERAGE_MIN', 'TYCON_MUTATION_CHECK', 'STOP_AUTONOMY', 'TYCON_HOME',
  'TYCON_HARNESS_LOCK_HELD', 'TYCON_GATE_ALL_SUITES', 'TYCON_SKILLS_DIR', 'TYCON_SUITE_RUNNER', 'TYCON_TEST_GATE_ALL_PARTS'];
const nuevo = (prefijo) => fs.realpathSync(fs.mkdtempSync(path.join(tmp, prefijo)));
const FECHA = '2026-01-01T00:00:00Z';
const gitEn = (d, ...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', d, ...a],
  { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA } });
const escribir = (d, rel, txt) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), txt); };

/**
 * Una copia del arnés hecha de enlaces, igual salvo lib/gate-read.js: `missing` (no está), `broken` (contesta un solo
 * valor) o `without-snapshot` (no contesta la foto del arranque y lee lo demás). Devuelve su test-gate.sh.
 */
function portonSinLectura(modo) {
  const t = nuevo('arbol-');
  const espejo = (origen, destino, salvo) => {
    fs.mkdirSync(destino, { recursive: true });
    for (const n of fs.readdirSync(origen)) if (n !== salvo) fs.symlinkSync(path.join(origen, n), path.join(destino, n));
  };
  const scripts = path.join(t, 'skills', 'tycon-pipeline', 'scripts');
  espejo(RAIZ, t, 'skills');
  espejo(path.join(RAIZ, 'skills'), path.join(t, 'skills'), 'tycon-pipeline');
  espejo(path.join(RAIZ, 'skills', 'tycon-pipeline'), path.dirname(scripts), 'scripts');
  espejo(SCRIPTS, scripts, 'lib');
  espejo(path.join(SCRIPTS, 'lib'), path.join(scripts, 'lib'), 'gate-read.js');
  const gr = path.join(scripts, 'lib', 'gate-read.js');
  if (modo === 'broken') fs.writeFileSync(gr, "process.stdout.write('pytest\\0');\n");
  if (modo === 'without-snapshot') fs.writeFileSync(gr, `if (process.argv[2] === 'photo') process.exit(1);\nrequire(${JSON.stringify(GR)}).main(process.argv.slice(2));\n`);
  return path.join(scripts, 'test-gate.sh');
}

function correrPorton(gate, repo, home, extra = {}) {
  const env = { ...process.env };
  for (const k of DEL_ENTORNO) delete env[k];
  const r = spawnSync('bash', [gate, repo], { cwd: repo, encoding: 'utf8', timeout: 240000,
    env: { ...env, HOME: home, USERPROFILE: home, ...extra } });
  let art = null; try { art = JSON.parse(fs.readFileSync(path.join(repo, '.advisors', 'tests-result.json'), 'utf8')); } catch (_) { art = null; }
  return { status: r.status, out: `${r.stdout}\n${r.stderr}`, art };
}

test('T8 GateRead_SinLectura_NoEsVerdeNiSinPruebas — sin gate-read.js, o roto, el portón sale en rojo y lo dice', () => {
  for (const modo of ['missing', 'broken']) {
    // un repo con su suite de `node --test` en verde: con la herramienta leída en blanco, el portón la corre y da verde
    const repo = nuevo('repo-');
    gitEn(repo, 'init', '-q'); gitEn(repo, 'config', 'user.email', 'prueba@ejemplo.invalid'); gitEn(repo, 'config', 'user.name', 'prueba');
    escribir(repo, 'package.json', '{"name":"r","scripts":{"test":"node --test"}}\n');
    escribir(repo, 'test/a.test.js', "require('node:test')('a', () => {});\n");
    gitEn(repo, 'add', '-A'); gitEn(repo, 'commit', '-q', '-m', 'base');
    const r = correrPorton(portonSinLectura(modo), repo, nuevo('home-'), { CLAUDE_CODE_SESSION_ID: 'gate-read' });
    // 🔴 mutación: `_tg_leer` que no falla cuando no llega un valor deja seguir con la herramienta en blanco
    assert.ok(r.status !== 0 && r.status !== 3, `${modo}: salió ${r.status}, que pasa por verde o por «sin pruebas»:\n${r.out}`);
    assert.notEqual(r.art && r.art.suite_green, true, `${modo}: quedó una constancia verde`);
    assert.match(r.out, /no pude leer la herramienta de pruebas del repo/, modo);
  }
});

test('T9 GateRead_SinFoto_NoGuardaElVerde — si la foto del arranque no se deja leer, el verde no se guarda', () => {
  // el laboratorio de test-gate-green-saved.test.js: un repo que acota, tres suites de bash y un marcador de prueba
  const repo = nuevo('repo-'); const home = nuevo('home-'); const state = nuevo('state-'); const skills = nuevo('skills-');
  gitEn(repo, 'init', '-q'); gitEn(repo, 'config', 'user.email', 'prueba@ejemplo.invalid'); gitEn(repo, 'config', 'user.name', 'prueba');
  const suite = (n) => `#!/usr/bin/env bash\n# lee docs/${n}.md\necho "${n}" >> "$GS_STATE/corridas"\nexit 0\n`;
  escribir(repo, 'scripts/tests/suites.json', `${JSON.stringify({ diarias: ['a', 'b'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh` })), semanales: [] })}\n`);
  for (const n of ['a', 'b']) { escribir(repo, `scripts/tests/${n}.test.sh`, suite(n)); escribir(repo, `docs/${n}.md`, `${n}\n`); }
  escribir(repo, '.test-gate.yaml', 'test_gate:\n  scope: touched\n  full_suite_by: "la CI de prueba"\n');
  escribir(repo, '.gitignore', '.advisors/\n');
  gitEn(repo, 'add', '-A'); gitEn(repo, 'commit', '-q', '-m', 'base');
  const base = gitEn(repo, 'rev-parse', 'HEAD').stdout.trim();
  for (const n of ['a', 'b']) fs.appendFileSync(path.join(repo, 'docs', `${n}.md`), 'tocado\n');
  const sid = 'gate-read-foto';
  const marcador = path.join(home, '.claude', '.tycon-pipeline', 'active', `${sid}.json`);
  escribir(home, path.relative(home, marcador), JSON.stringify({ storyId: '9.263', storyPath: '', repoPath: repo, baseSha: base, sessionId: sid,
    startedAt: new Date().toISOString(), lastTouch: new Date().toISOString(), stepsCompleted: [0, 1, 2, 3, 4, 5], stepsPending: [6, 7, 8, 9, 10, 11],
    filesTouched: [], iterations: {}, fileEvents: [], checks: {} }));
  const r = correrPorton(portonSinLectura('without-snapshot'), repo, home, { CLAUDE_CODE_SESSION_ID: sid, GS_STATE: state, TYCON_SKILLS_DIR: skills });
  assert.equal(r.status, 0, r.out);
  // 🔴 mutación: arrancar la foto en blanco da por buena una foto que no se leyó y guarda el verde con ella
  const guardado = (JSON.parse(fs.readFileSync(marcador, 'utf8')).testsGreenFull || []).find((x) => x.repo === repo);
  assert.equal(guardado, undefined, `guardó el verde sin haber leído la foto:\n${r.out}`);
  // y el renglón de la corrida dice por qué no guardó
  const registro = fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
  assert.match(registro, /"guardo":"no","guardo_motivo":"no pude leer la foto del arranque/, registro);
});
