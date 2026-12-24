'use strict';
/**
 * test-scope-table.test.js — la tabla de casos del freno de pruebas sin alcance, corrida con el bash con el que el arnés
 * corre sus guiones en esta máquina: en Windows, el de Git (`findGitBash()`); en la Mac y en Linux, el del PATH.
 *
 * La misma tabla la corre `test-scope-guard.test.sh` con el bash de la Mac. Ésta existe para que corra también en el
 * ensayo de Windows (escenario `portable` de la 182, paso `suites`), que corre suites de Node: el freno es un guion de
 * bash que llama a Node, y en Windows eso pasa por el bash de Git, sus rutas y sus finales de línea.
 *
 * Correr:   node scripts/tests/test-scope-table.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { findGitBash } = require('../lib/git-bash.js');

const RAIZ = path.join(__dirname, '..', '..');
const GUARD = path.join(RAIZ, 'scripts', 'hooks', 'test-scope-guard-pre.sh').replace(/\\/g, '/');
const { casos } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'test-scope-guard-cases.json'), 'utf8'));
const A_LA_VEZ = 4;
const TOPE_MS = 30000;   // un freno que se cuelga es un rojo con nombre, no una suite colgada

/** El freno con un caso: su código de salida (o por qué no lo hay). */
function frena(bash, casa, c) {
  const env = Object.assign({}, process.env, { HOME: casa, USERPROFILE: casa });
  delete env.TYCON_TEST_SCOPE_GUARD;
  delete env.TYCON_FULL_SUITE;
  // la tabla mide el alcance; la regla salida-cortada (`pytest a.py | tail -5`) tiene su propia suite, test-output-cut.test.js
  env.TYCON_TEST_OUTPUT_CUT = '0';
  return new Promise((listo) => {
    const p = spawn(bash, [GUARD], { env, stdio: ['pipe', 'ignore', 'ignore'] });
    const reloj = setTimeout(() => { p.kill('SIGKILL'); listo(`venció el tope de ${TOPE_MS} ms`); }, TOPE_MS);
    p.on('error', (e) => { clearTimeout(reloj); listo(`no arrancó: ${e.code || e.message}`); });
    p.on('close', (codigo) => { clearTimeout(reloj); listo(codigo); });
    p.stdin.on('error', () => {});
    p.stdin.end(JSON.stringify({ tool_name: c.herramienta || 'Bash', tool_input: { command: c.cmd }, cwd: casa }));
  });
}

async function correrTabla() {
  const bash = findGitBash();
  assert.ok(bash.path, `no hay con qué correr el freno: ${bash.reason}`);
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'test-scope-table-'));
  const mal = [];
  try {
    let siguiente = 0;
    const trabajador = async () => {
      while (siguiente < casos.length) {
        const c = casos[siguiente++];
        const dio = await frena(bash.path, casa, c);
        const espera = c.espera === 'frena' ? 2 : 0;
        if (dio !== espera) mal.push({ c, dio, espera });
      }
    };
    await Promise.all(Array.from({ length: A_LA_VEZ }, trabajador));
  } finally {
    fs.rmSync(casa, { recursive: true, force: true });
  }
  return mal;
}

// se lanza una sola vez para W1 y W2; un rechazo (sin bash) se guarda y lo dice cada prueba, no queda suelto
const resultado = correrTabla().catch((e) => ({ error: e }));
const tabla = async () => { const r = await resultado; if (r.error) throw r.error; return r; };
const lista = (m) => m.map((x) => `  esperaba ${x.espera} y dio ${x.dio}${x.c.herramienta ? ` (${x.c.herramienta})` : ''}: ${JSON.stringify(x.c.cmd)}`).join('\n');

test('W1 Guard_MeasuredCases_GitBash @story-7.52 @ac-7 — la tabla entera da lo esperado con el bash del arnés', async () => {
  // el mínimo sigue a la tabla: una que se achica en silencio deja formas sin probar
  assert.ok(casos.length >= 550, `la tabla trae ${casos.length} casos`);
  const mal = await tabla();
  assert.strictEqual(mal.length, 0, `${mal.length} de ${casos.length} casos no dan lo esperado:\n${lista(mal)}`);
});

test('W2 Guard_751Passes_StillPass_GitBash @story-7.52 @ac-6 — lo que pasaba en la 7.51 sigue pasando', async () => {
  const mal = (await tabla()).filter((x) => x.c.grupo === 'pasan-7.51' && x.espera === 0);
  assert.strictEqual(mal.length, 0, `${mal.length} de los que pasaban en la 7.51 ahora frenan:\n${lista(mal)}`);
});

test('W3 Reader_HostileInput_DecidesFast @story-7.52 @ac-3 — un comando enorme o retorcido frena rápido, sin colgarse ni romperse', () => {
  const { analizar } = require('../lib/test-scope.js');
  const formas = {
    'pwsh repetido hasta el tope y la suite al final': 'pwsh '.repeat(50000) + 'dotnet test',
    'más largo que el tope': 'x'.repeat(300 * 1024) + ' npm test',
    'docker exec anidado treinta veces': 'docker exec c '.repeat(30) + 'dotnet test',
    'un prefijo repetido miles de veces': 'nice '.repeat(20000) + 'npm test',
    'envoltorios anidados': 'bash -c "'.repeat(12) + 'npm test' + '"'.repeat(12),
  };
  for (const [que, cmd] of Object.entries(formas)) {
    // stable-data: el reloj sólo mide cuánto tarda la lectura, no depende de la fecha
    const ini = Date.now();
    const r = analizar(cmd);
    const ms = Date.now() - ini;
    assert.strictEqual(r.veredicto, 'frena', `${que}: dio ${r.veredicto}`);
    assert.ok(ms < 3000, `${que}: tardó ${ms} ms`);
  }
  // el tope no frena un archivo grande escrito con un heredoc que nombra una herramienta: su cuerpo es texto
  const archivo = "cat > notas.md <<'EOF'\n" + 'correr npm test antes de mergear\n'.repeat(8000) + 'EOF\n';
  assert.notStrictEqual(analizar(archivo).veredicto, 'frena', 'un heredoc grande a un archivo frenó');
});

/** The brake with one command in a home of its own; `change` ({ fact: answer }) rewrites the rules table it reads. */
function runGuard(command, { tool = 'Bash', change = null, marker = null } = {}) {
  const bash = findGitBash();
  assert.ok(bash.path, `no hay con qué correr el freno: ${bash.reason}`);
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'test-scope-rules-')));
  try {
    const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '' };
    for (const k of ['TYCON_TEST_SCOPE_GUARD', 'TYCON_FULL_SUITE', 'TYCON_TEST_OUTPUT_CUT', 'TYCON_PASS_OPEN_TESTS']) delete env[k];
    if (marker) {
      const f = require('../../skills/tycon-pipeline/scripts/lib/open-runs.js').markerPath('rules-session', home);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(marker));
    }
    if (change) {
      const preload = path.join(home, 'change-rules.js');
      fs.writeFileSync(preload, `'use strict';
const fs = require('fs'); const read = fs.readFileSync; const change = ${JSON.stringify(change)};
const walk = (x) => { if (!x || typeof x !== 'object') return; if (change[x.fact]) x.answer = change[x.fact]; Object.values(x).forEach(walk); };
fs.readFileSync = function (f, ...rest) {
  const out = read.call(this, f, ...rest);
  if (!/command-rules\\.json$/.test(String(f))) return out;
  const table = JSON.parse(String(out)); walk(table); return JSON.stringify(table);
};
`);
      env.NODE_OPTIONS = `${env.NODE_OPTIONS || ''} --require "${preload.replace(/\\/g, '/')}"`.trim();
    }
    const r = spawnSync(bash.path, [GUARD], { env, encoding: 'utf8', timeout: TOPE_MS, input: JSON.stringify({ tool_name: tool, session_id: 'rules-session', cwd: home, tool_input: { command } }) });
    let log = '';
    try { log = fs.readFileSync(path.join(require('../setup/harness/tycon-home.js').stateDir(home), 'frenos.jsonl'), 'utf8'); } catch { /* sin registro */ }
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, log };
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

const CARD = `
🛑 TYCON test-scope-guard BLOCK [TEST-DISCIPLINE]

Comando: npm test

Motivo: comando de test SIN scope. La suite completa sin filtro corre en paralelo en casi todos los
núcleos, y en una máquina de 8 núcleos y 16 GB ya la dejó congelada 2 veces (se quedó sin memoria).

Regla (test-execution-discipline.md):
  - Iterando → SOLO el archivo tocado, con filtro:
      npm test -- <patrón>            (vitest posicional)
      dotnet test --filter "FullyQualifiedName~<Clase>"
      dotnet test tests/<Proyecto>/<Proyecto>.csproj
      node --test <archivo>.test.js
  - Suite completa → en el portón de /tycon-merge-to-main o cuando el dev la pide (el paso «Correr las pruebas» del
    pipeline la corre por test-gate.sh). Mejor no en paralelo con subagentes. Fuera de eso, correrla igual
    lo decide la persona, no el agente: no le dictes cómo. Si pregunta cómo seguir, señalale la guía
    (guides/test-execution-discipline.md).

Cómo seguir: corré sólo las pruebas de lo que tocaste, con el filtro de arriba.
`;

// 🔴 Falla con: el texto de la tabla distinto del cartel, un salto de línea perdido entre el lector y el gancho, o el
// freno que deja de anotar.
test('W4 Guard_Card_LetterByLetter — el cartel de la suite completa, entero, por las dos consolas', () => {
  for (const tool of ['Bash', 'PowerShell']) {
    const r = runGuard('npm test', { tool });
    assert.strictEqual(r.status, 2, tool);
    assert.strictEqual(r.stdout, '', tool);
    assert.strictEqual(r.stderr.trim(), CARD.trim(), tool);
    assert.match(r.log, /"regla":"suite-completa","veredicto":"bloqueo"/, tool);
  }
});

// 🔴 Falla con: un freno que decide por su cuenta y no lee la respuesta en el reglamento.
test('W5 Guard_TableRules — cambiar la respuesta de una fila cambia lo que hace el freno', () => {
  const cut = 'node --test a.test.js | tail -3';
  // stable-data: el gancho compara el lanzamiento con el reloj real; ninguna prueba compara la hora
  const marker = { storyId: '1.1', adversarial: { runId: 'wf_x', launchedAt: new Date().toISOString(), sessionId: 'rules-session' }, adversarialPasses: [] };
  const full = runGuard('npm test', { change: { 'full-suite': 'pass' } });
  assert.strictEqual(full.status, 0, full.stderr);
  assert.strictEqual(runGuard('TYCON_FULL_SUITE=1 npm test').status, 0);
  assert.strictEqual(runGuard('TYCON_FULL_SUITE=1 npm test', { change: { 'full-suite-prefixed': 'stop' } }).status, 2);
  const warned = runGuard(cut);
  assert.strictEqual(warned.status, 0, warned.stderr);
  assert.match(warned.stdout, /salida-cortada/);
  const never = runGuard(cut, { change: { 'output-cut': 'stop' } });
  assert.deepStrictEqual([never.status, never.stdout], [0, warned.stdout], 'la salida cortada sólo avisa: ninguna fila la vuelve freno');
  assert.strictEqual(runGuard(cut, { change: { 'output-cut': 'pass' } }).stdout, '');
  const open = runGuard('node --test a.test.js', { marker });
  assert.strictEqual(open.status, 0, 'la regla del pase abierto sigue en sombra: no frena');
  assert.match(open.log, /"regla":"pase-abierto","veredicto":"sombra"/);
  assert.doesNotMatch(runGuard('node --test a.test.js', { marker, change: { 'tests-during-pass': 'pass' } }).log, /pase-abierto/);
});
