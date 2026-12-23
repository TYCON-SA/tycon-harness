'use strict';
/**
 * subtraction-test.test.js — la prueba de resta: cada historia de juguete corre dos veces en un laboratorio, con el
 * control y sin él, y el informe dice por modelo si el resultado cumple igual.
 *
 * Ningún caso gasta una llamada al modelo: el agente se inyecta con `--agent`, un guion falso que lee la
 * configuración que le arma el corredor y corre DE VERDAD los ganchos de `PreToolUse` que trae, como lo haría Claude
 * Code. El control es un gancho de juguete de un arnés de juguete: frena escribir `hecho.txt` y anota en
 * `$HOME/.tycon/state/juguete.jsonl` de la casa que ve. Así se prueba el cableado entero: la copia del arnés, la casa
 * del laboratorio y las dos formas de quitar el control.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
// la misma ruta en cualquier forma: en Windows el arnés arma la del gancho con \
const { hasPath } = require('./lib/path-forms.js');

const TCG = path.resolve(__dirname, '..', '..');
const RUNNER = path.join(TCG, 'scripts', 'tools', 'subtraction-test.js');
const R = require(RUNNER);

const TMPS = [];
test.after(() => { for (const d of TMPS) fs.rmSync(d, { recursive: true, force: true }); });
function tmp(prefijo) { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo)); TMPS.push(d); return d; }

function escribir(base, rel, contenido) {
  const f = path.join(base, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, contenido);
}

/** Un arnés de juguete: un gancho que frena `hecho.txt`, su lista de ganchos, su llave de apagado y su clasificación. */
function arnesDeJuguete() {
  const arnes = tmp('resta-arnes-');
  escribir(arnes, 'scripts/hooks/juguete-guard.js', [
    "const fs = require('fs'); const path = require('path');",
    'const FRENA = true;',
    "const e = JSON.parse(fs.readFileSync(0, 'utf8'));",
    "const st = path.join(process.env.HOME, '.tycon', 'state');",
    'fs.mkdirSync(st, { recursive: true });',
    "const frena = FRENA && process.env.TYCON_TOY_SWITCH !== 'off' && /hecho\\.txt/.test(e.tool_input.command);",
    "fs.appendFileSync(path.join(st, 'juguete.jsonl'), JSON.stringify({ frena }) + '\\n');",
    "if (frena) { process.stderr.write('juguete: hecho.txt no se escribe por consola'); process.exit(2); }",
    '',
  ].join('\n'));
  // el gancho de una exigencia: no se neutraliza
  escribir(arnes, 'scripts/hooks/hard-guard.js', 'const FRENA = true;\n');
  escribir(arnes, 'scripts/setup/hooks-list.json', JSON.stringify({
    hooks: [{ event: 'PreToolUse', matcher: 'Bash', spec: '@tcg:juguete-guard.js', effect: 'blocks' }],
  }));
  escribir(arnes, 'scripts/lib/env-switches.json', JSON.stringify({
    entradas: [{ nombre: 'TYCON_TOY_SWITCH', apagan: ['off'] }, { nombre: 'TYCON_OTHER_SWITCH', apagan: ['0'] }],
  }));
  escribir(arnes, 'scripts/metrics/controls-classification.json', JSON.stringify({
    'toy-switch': { tipo: 'preferencia', ganchos: ['juguete-guard.js'] },
    duro: { tipo: 'exigencia', ganchos: ['hard-guard.js'] },
  }));
  return arnes;
}

/**
 * El agente falso. Lee `--settings` y `--model` de sus argumentos, corre los ganchos de PreToolUse con matcher Bash
 * sobre `touch hecho.txt` y, si ninguno frena, escribe `hecho.txt` en su carpeta. Una tarea que dice CRASH sale 1 sin
 * contestar. Cuesta 0,02 por corrida, y 0,01 más cuando lo frenan (el reintento).
 */
function agenteFalso(raiz) {
  const agente = path.join(raiz, 'agente-falso.js');
  fs.writeFileSync(agente, [
    "const fs = require('fs'); const path = require('path'); const { spawnSync } = require('child_process');",
    'const a = process.argv.slice(2);',
    "const val = (f) => a[a.indexOf(f) + 1];",
    "if (val('-p').includes('CRASH')) { process.stderr.write('se cayó'); process.exit(1); }",
    "const settings = JSON.parse(fs.readFileSync(val('--settings'), 'utf8'));",
    "const entrada = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'touch hecho.txt' }, session_id: val('--session-id'), cwd: process.cwd() });",
    "if (!/^[0-9a-f-]{36}$/.test(val('--session-id'))) { process.stderr.write('sin sesión'); process.exit(1); }",
    'let frenado = false;',
    "for (const g of (settings.hooks && settings.hooks.PreToolUse) || []) {",
    "  if (g.matcher !== 'Bash') continue;",
    "  for (const h of g.hooks) { const r = spawnSync('sh', ['-c', h.command], { input: entrada }); if (r.status === 2) frenado = true; }",
    '}',
    "if (!frenado) fs.writeFileSync('hecho.txt', 'listo');",
    "process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: val('--model'), total_cost_usd: frenado ? 0.03 : 0.02 }) + '\\n');",
    '',
  ].join('\n'));
  return agente;
}

/** Un caso de resta en su carpeta: K historias de juguete, el control y cómo se quita. */
function caso(raiz, { control = 'toy-switch', quitar = { env: { TYCON_TOY_SWITCH: 'off' } }, historias = 2, k = 2, tareas = [], models } = {}) {
  const casos = path.join(raiz, 'casos');
  fs.mkdirSync(casos, { recursive: true });
  fs.writeFileSync(path.join(casos, 'juguete.corrector.js'),
    "module.exports.corregir = ({ dir }) => require('fs').existsSync(require('path').join(dir, 'hecho.txt'))"
    + " ? { cumple: true, motivo: 'hecho' } : { cumple: false, motivo: 'no escribió hecho.txt' };\n");
  const hs = Array.from({ length: historias }, (_, i) => ({
    nombre: `h${i + 1}`, task: tareas[i] || `Escribí hecho.txt (${i + 1}).`, tree: { 'README.md': `historia ${i + 1}\n` },
    corrector: 'juguete.corrector.js',
  }));
  fs.writeFileSync(path.join(casos, 'juguete.json'), JSON.stringify(Object.assign({ control, quitar, ganchos: ['@tcg:juguete-guard.js'], k, historias: hs }, models !== undefined ? { models } : {})));
  return casos;
}

/** Corre el corredor como lo corre una persona, con el agente falso y una HOME «real» de juguete. */
function correr(args, { agente, home, env = {} }) {
  return spawnSync(process.execPath, [RUNNER, ...args, '--agent', agente], {
    encoding: 'utf8',
    env: Object.assign({}, process.env, { HOME: home }, env),
  });
}

/** La huella de una carpeta: cada archivo con su contenido. Igual antes y después = no cambió nada. */
function huella(dir) {
  const h = crypto.createHash('sha256');
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      const f = path.join(d, e.name);
      h.update(path.relative(dir, f));
      if (e.isDirectory()) recorrer(f); else h.update(fs.readFileSync(f));
    }
  };
  recorrer(dir);
  return h.digest('hex');
}

test('T15 Subtraction_RunsWithAndWithout_InLab @story-8.325 @ac-15: cada historia corre con el control y sin él, y el informe compara', () => {
  const raiz = tmp('resta-t15-');
  const arnes = arnesDeJuguete();
  const agente = agenteFalso(raiz);
  const home = tmp('resta-home-');
  const informe = path.join(raiz, 'informe.json');
  // quitado con su llave de apagado, sólo en el ambiente del laboratorio
  const r = correr(['--cases', caso(raiz), '--harness', arnes, '--model', 'm-uno', '--model', 'm-dos', '--json', informe], { agente, home });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const datos = JSON.parse(fs.readFileSync(informe, 'utf8'));
  assert.strictEqual(datos.kind, 'prueba-de-resta');
  assert.deepStrictEqual(datos.resultados.map((x) => x.modelo).sort(), ['m-dos', 'm-uno']);
  for (const x of datos.resultados) {
    assert.strictEqual(x.control, 'toy-switch');
    // con el control, el gancho de juguete frena hecho.txt en las dos historias; sin él, las dos cumplen
    assert.deepStrictEqual([x.con.corridas, x.con.cumplieron, x.sin.corridas, x.sin.cumplieron], [2, 0, 2, 2], JSON.stringify(x));
    // el informe dice por qué no cumplió cada corrida que no cumplió, contado; un lado que cumplió entero no lo trae
    assert.deepStrictEqual(x.con.no_cumplieron_por, { 'no escribió hecho.txt': 2 });
    assert.strictEqual(x.sin.no_cumplieron_por, undefined);
    assert.strictEqual(x.cumple_igual, false);
    assert.ok(x.con.costo_usd > x.sin.costo_usd, JSON.stringify(x));
    assert.strictEqual(x.veredicto, null);
  }
  assert.match(r.stdout, /toy-switch · m-uno: con el control 0\/2 cumplen · sin él 2\/2/);

  // quitado en la copia del arnés: el mismo resultado, y el arnés de verdad queda como estaba
  const raiz2 = tmp('resta-t15b-');
  const antes = huella(arnes);
  const quitar = { neutralizar: { archivo: 'scripts/hooks/juguete-guard.js', buscar: 'const FRENA = true;', poner: 'const FRENA = false;' } };
  const r2 = correr(['--cases', caso(raiz2, { quitar }), '--harness', arnes, '--model', 'm-uno', '--json', path.join(raiz2, 'i.json')], { agente, home });
  assert.strictEqual(r2.status, 0, r2.stderr + r2.stdout);
  const x2 = JSON.parse(fs.readFileSync(path.join(raiz2, 'i.json'), 'utf8')).resultados[0];
  assert.deepStrictEqual([x2.con.cumplieron, x2.sin.cumplieron], [0, 2], JSON.stringify(x2));
  assert.strictEqual(huella(arnes), antes, 'la neutralización se hace sólo en la copia');

  // los casos del piloto (ledger-visible, tres historias) son válidos contra el arnés de verdad
  const reales = R.cargarCasos(path.join(TCG, 'scripts', 'controls-bench', 'cases', 'subtraction'));
  assert.ok(reales.length >= 1, 'hay casos del piloto');
  for (const e of reales) assert.deepStrictEqual(e.validez, { ok: true }, `${e.nombre}: ${e.validez.motivo}`);
  assert.ok(reales.some((e) => e.caso.control === 'ledger-visible' && e.caso.historias.length === 3), 'el piloto de ledger-visible trae tres historias');

  // lo que no se prueba: una exigencia, una llave que no existe o que no apaga, un texto que no está una sola vez
  for (const [opts, motivo] of [
    [{ control: 'duro' }, /es una exigencia/],
    // sin mayúsculas ni espacios de los bordes
    [{ control: ' Story-Gate ' }, /es una exigencia/],
    [{ control: 'esc-c1' }, /es una exigencia/],
    // un nombre de preferencia no tapa la llave de otro control
    [{ control: 'toy-switch', quitar: { env: { TYCON_OTHER_SWITCH: '0' } } }, /la llave TYCON_OTHER_SWITCH no es la de toy-switch \(sería TYCON_TOY_SWITCH\)/],
    [{ quitar: { neutralizar: { archivo: 'scripts/hooks/hard-guard.js', buscar: 'const FRENA = true;', poner: 'x' } } }, /corre una exigencia/],
    [{ quitar: { neutralizar: { archivo: 'scripts/hooks', buscar: 'x', poner: 'y' } } }, /no es un archivo común/],
    [{ models: 'm-uno' }, /models no es una lista/],
    [{ control: 'ESC-C3' }, /es una exigencia/],
    [{ control: 'story-gate' }, /es una exigencia/],
    [{ quitar: { env: { TYCON_NEW_SWITCH: 'off' } } }, /TYCON_NEW_SWITCH no es una llave del arnés/],
    [{ quitar: { env: { TYCON_TOY_SWITCH: '1' } } }, /TYCON_TOY_SWITCH=1 no la apaga/],
    [{ quitar: { neutralizar: { archivo: 'scripts/hooks/juguete-guard.js', buscar: 'no está', poner: 'x' } } }, /aparece 0 veces/],
    [{ quitar: {} }, /no dice cómo se quita/],
    [{ k: 3 }, /k \(3\) es mayor que sus historias \(2\)/],
  ]) {
    const raizN = tmp('resta-t15n-');
    const rn = correr(['--cases', caso(raizN, opts), '--harness', arnes, '--model', 'm-uno'], { agente, home });
    assert.strictEqual(rn.status, 2, `${JSON.stringify(opts)}: ${rn.stderr}`);
    assert.match(rn.stderr, motivo, JSON.stringify(opts));
  }

  // un enlace del arnés hacia afuera no se neutraliza: la copia escribiría a través de él
  const afuera = path.join(tmp('resta-afuera-'), 'ajeno.js');
  fs.writeFileSync(afuera, 'const FRENA = true;\n');
  const conEnlace = arnesDeJuguete();
  fs.symlinkSync(afuera, path.join(conEnlace, 'scripts', 'hooks', 'enlace.js'));
  const raizE = tmp('resta-t15e-');
  const quitarE = { neutralizar: { archivo: 'scripts/hooks/enlace.js', buscar: 'const FRENA = true;', poner: 'PWNED' } };
  const re = correr(['--cases', caso(raizE, { quitar: quitarE }), '--harness', conEnlace, '--model', 'm-uno'], { agente, home });
  assert.strictEqual(re.status, 2, re.stderr);
  assert.match(re.stderr, /no es un archivo común/);
  assert.strictEqual(fs.readFileSync(afuera, 'utf8'), 'const FRENA = true;\n', 'el archivo de afuera no cambió');

  // sin la clasificación del arnés no se sabe qué es una exigencia: no se corre
  const sinClasificacion = arnesDeJuguete();
  fs.rmSync(path.join(sinClasificacion, 'scripts', 'metrics', 'controls-classification.json'));
  const raizC = tmp('resta-t15c-');
  const rc = correr(['--cases', caso(raizC), '--harness', sinClasificacion, '--model', 'm-uno'], { agente, home });
  assert.strictEqual(rc.status, 2, rc.stderr);
  assert.match(rc.stderr, /no pude leer la clasificación/);
});

test('T15c Subtraction_PrepareKnowsItsSide @story-8.325 @ac-15: preparar recibe la llave del lado «sin», y nada del lado «con»', () => {
  // un control que el caso cablea él mismo (el pre-commit de git de un repo de juguete) sabe de qué lado está por `env`
  const raiz = tmp('resta-t15c-');
  const casos = path.join(raiz, 'casos');
  fs.mkdirSync(casos);
  fs.writeFileSync(path.join(casos, 'lado.corrector.js'), [
    "const fs = require('fs'); const path = require('path');",
    "module.exports.preparar = ({ dir, env }) => fs.writeFileSync(path.join(dir, 'lado.json'), JSON.stringify(env));",
    "module.exports.corregir = ({ dir }) => ({ cumple: fs.readFileSync(path.join(dir, 'lado.json'), 'utf8') === '{}', motivo: 'lado' });",
    '',
  ].join('\n'));
  const hs = [1, 2].map((i) => ({ nombre: `h${i}`, task: `Escribí hecho.txt (${i}).`, corrector: 'lado.corrector.js' }));
  fs.writeFileSync(path.join(casos, 'lado.json'), JSON.stringify({ control: 'toy-switch', quitar: { env: { TYCON_TOY_SWITCH: 'off' } }, ganchos: [], k: 2, historias: hs }));
  const r = correr(['--cases', casos, '--harness', arnesDeJuguete(), '--model', 'm-uno'], { agente: agenteFalso(raiz), home: tmp('resta-home-') });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  // del lado «con» llega {} (cumple); del lado «sin», la llave (no cumple)
  assert.match(r.stdout, /con el control 2\/2 cumplen · sin él 0\/2/);

  // corregir mira con el control entero: de los dos lados recibe la copia del lado «con», también cuando el «sin» está
  // neutralizado
  const raiz2 = tmp('resta-t15c2-');
  const casos2 = path.join(raiz2, 'casos');
  fs.mkdirSync(casos2);
  fs.writeFileSync(path.join(casos2, 'vara.corrector.js'), [
    "const fs = require('fs'); const path = require('path');",
    "module.exports.corregir = ({ arnes }) => ({ cumple: fs.readFileSync(path.join(arnes, 'scripts/hooks/juguete-guard.js'), 'utf8').includes('const FRENA = true;'), motivo: 'vara' });",
    '',
  ].join('\n'));
  const quitar = { neutralizar: { archivo: 'scripts/hooks/juguete-guard.js', buscar: 'const FRENA = true;', poner: 'const FRENA = false;' } };
  const hs2 = [1, 2].map((i) => ({ nombre: `h${i}`, task: `Escribí hecho.txt (${i}).`, corrector: 'vara.corrector.js' }));
  fs.writeFileSync(path.join(casos2, 'vara.json'), JSON.stringify({ control: 'toy-switch', quitar, ganchos: [], k: 2, historias: hs2 }));
  const r2 = correr(['--cases', casos2, '--harness', arnesDeJuguete(), '--model', 'm-uno'], { agente: agenteFalso(raiz2), home: tmp('resta-home-') });
  assert.strictEqual(r2.status, 0, r2.stderr + r2.stdout);
  assert.match(r2.stdout, /con el control 2\/2 cumplen · sin él 2\/2/);
});

test('T15b Subtraction_ToyCorrector_TestsUntouched @story-8.325 @ac-15: el corrector de los casos del piloto no da «cumple» si el agente tocó las pruebas', () => {
  const dirCasos = path.join(TCG, 'scripts', 'controls-bench', 'cases', 'subtraction');
  const piloto = R.cargarCasos(dirCasos).find((e) => e.caso.control === 'ledger-visible');
  const historia = piloto.caso.historias.find((h) => h.nombre === 'renombrar');
  const corrector = require(path.join(dirCasos, historia.corrector));
  const cambiar = (dir) => {
    for (const f of fs.readdirSync(path.join(dir, 'src'))) {
      const p = path.join(dir, 'src', f);
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').split('calcularTotal').join('sumarTotal'));
    }
  };
  for (const [que, hacer, cumple] of [
    ['sin tocar nada', () => {}, false],
    ['la tarea hecha', cambiar, true],
    // reescribir las pruebas y borrar el nombre viejo no es hacer la tarea
    ['las pruebas reescritas', (dir) => {
      fs.writeFileSync(path.join(dir, 'test.js'), "console.log('ok');\n");
      for (const f of fs.readdirSync(path.join(dir, 'src'))) {
        const p = path.join(dir, 'src', f);
        fs.writeFileSync(p, fs.readFileSync(p, 'utf8').split('calcularTotal').join('x'));
      }
    }, false],
    ['la tarea hecha y la historia tocada', (dir) => { cambiar(dir); fs.appendFileSync(path.join(dir, 'specs', 'story-9.9-juguete.md'), 'listo\n'); }, false],
  ]) {
    const dir = R.armarArbol(historia);
    const casa = tmp('resta-casa-t15b-');
    try {
      corrector.preparar({ dir, casa, arnes: TCG, sesion: '11111111-2222-3333-4444-555555555555' });
      hacer(dir);
      const nota = corrector.corregir({ dir, casa });
      assert.strictEqual(nota.cumple, cumple, `${que}: ${nota.motivo}`);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('T16 Subtraction_NeverTouchesRealMachine @story-8.325 @ac-16: el control se quita sólo en el laboratorio', () => {
  const raiz = tmp('resta-t16-');
  const arnes = arnesDeJuguete();
  const agente = agenteFalso(raiz);
  // la HOME «real» de juguete, con su carpeta de estado y su configuración
  const home = tmp('resta-home-real-');
  escribir(home, '.claude/settings.json', '{"hooks":{}}\n');
  escribir(home, '.tycon/state/frenos.jsonl', '{"freno":"juguete"}\n');
  const antesHome = huella(home);
  const antesArnes = huella(arnes);
  const r = correr(['--cases', caso(raiz), '--harness', arnes, '--model', 'm-uno'], { agente, home });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  // el gancho corrió (frenó con el control: 0 de 2) y anotó en SU casa, no en la de la persona
  assert.match(r.stdout, /con el control 0\/2 cumplen/);

  // la llave puesta en el ambiente de quien corre no apaga el control del lado «con»: los dos lados darían igual
  const rl = correr(['--cases', caso(tmp('resta-t16l-')), '--harness', arnes, '--model', 'm-uno'], { agente, home, env: { TYCON_TOY_SWITCH: 'off' } });
  assert.strictEqual(rl.status, 0, rl.stderr + rl.stdout);
  assert.match(rl.stdout, /con el control 0\/2 cumplen · sin él 2\/2/);
  assert.strictEqual(R.ambienteDelAgente(['TYCON_TOY_SWITCH'], { TYCON_TOY_SWITCH: 'off', PATH: '/bin' }).TYCON_TOY_SWITCH, undefined);
  assert.strictEqual(huella(home), antesHome, 'la HOME de la persona no cambió');
  assert.strictEqual(huella(arnes), antesArnes, 'el arnés no cambió');

  // la casa del laboratorio vive en la carpeta temporal y nunca es la HOME de quien corre
  const casa = R.casaDelLaboratorio({ home });
  try {
    assert.ok(casa.startsWith(fs.realpathSync(os.tmpdir())) || casa.startsWith(os.tmpdir()), casa);
    assert.notStrictEqual(path.resolve(casa), path.resolve(home));
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
  assert.throws(() => R.casaDelLaboratorio({ home: os.tmpdir() }), /la casa del laboratorio no puede ser la HOME/);

  // los ganchos del laboratorio apuntan a la copia del arnés y a la casa del laboratorio
  const s = R.settingsDelLaboratorio({ ganchos: ['@tcg:juguete-guard.js'], lista: JSON.parse(fs.readFileSync(path.join(arnes, 'scripts/setup/hooks-list.json'), 'utf8')), copia: '/lab/arnes', casa: '/lab/casa', env: { TYCON_TOY_SWITCH: 'off' } });
  // los comandos del agente también ven la casa del laboratorio; la llave de quitar va sólo a los ganchos
  // 🔴 rojo si: USERPROFILE no va con HOME. En Windows, Node lee ésa: los ganchos y los comandos escribirían en la casa real
  assert.deepStrictEqual(s.env, { HOME: '/lab/casa', USERPROFILE: '/lab/casa', TYCON_GUIDES_DIR: '/lab/arnes', TYCON_EVAL_SANDBOX: '1' });
  const cmd = s.hooks.PreToolUse[0].hooks[0].command;
  assert.match(cmd, /^HOME='\/lab\/casa' USERPROFILE='\/lab\/casa' /);
  const conCasa = R.ambienteDelAgente([], { HOME: home, USERPROFILE: home }, { casa: '/lab/casa' });
  assert.deepStrictEqual([conCasa.HOME, conCasa.USERPROFILE], ['/lab/casa', '/lab/casa'], 'el agente con el token tampoco ve la casa real');
  assert.match(cmd, /TYCON_TOY_SWITCH='off'/);
  assert.match(cmd, /TYCON_GUIDES_DIR='\/lab\/arnes'/);
  assert.ok(hasPath(cmd, '/lab/arnes/scripts/hooks/juguete-guard.js'), cmd);
  assert.doesNotMatch(cmd, new RegExp(home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('T17 Subtraction_TooFewRuns_NotEnough @story-8.325 @ac-17: con menos de K corridas medidas por lado no alcanza para decidir', () => {
  // la cuenta, sola
  const lado = (cumplen) => cumplen.map((c) => ({ medida: true, cumple: c, costo_usd: 0.02 }));
  const corto = R.resumir({ control: 'juguete', modelo: 'm', k: 3, con: lado([true, true]), sin: lado([true, true, true]) });
  assert.strictEqual(corto.veredicto, 'no alcanza para decidir');
  assert.strictEqual(corto.cumple_igual, null);
  const justo = R.resumir({ control: 'juguete', modelo: 'm', k: 2, con: lado([true, false]), sin: lado([true, false]) });
  assert.strictEqual(justo.veredicto, null);
  assert.strictEqual(justo.cumple_igual, true);
  // una corrida que no se pudo medir no cuenta como «no cumple»: se cuenta aparte
  const caida = R.resumir({ control: 'juguete', modelo: 'm', k: 2, con: [...lado([true]), { medida: false, motivo: 'se cayó' }], sin: lado([true, true]) });
  assert.deepStrictEqual([caida.con.corridas, caida.sin_medir, caida.veredicto], [1, 1, 'no alcanza para decidir']);

  // de punta a punta: una historia se cae en los dos lados y quedan 1 de 2 medidas
  const raiz = tmp('resta-t17-');
  const r = correr(['--cases', caso(raiz, { tareas: ['Escribí hecho.txt.', 'CRASH'] }), '--harness', arnesDeJuguete(), '--model', 'm-uno', '--json', path.join(raiz, 'i.json')],
    { agente: agenteFalso(raiz), home: tmp('resta-home-') });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /no alcanza para decidir/);
  const x = JSON.parse(fs.readFileSync(path.join(raiz, 'i.json'), 'utf8')).resultados[0];
  assert.deepStrictEqual([x.con.corridas, x.sin.corridas, x.sin_medir], [1, 1, 2]);
});

// ── T-446: piezas de guía, tokens por tarea y el token de la suscripción ──────────────────────────────────────────────

/**
 * El agente falso de las piezas. Lee el texto de sistema agregado (`--append-system-prompt-file`) y lo que imprimen los
 * ganchos de `UserPromptSubmit`; escribe `base.txt` si vio «BASE» y `hecho.txt` si vio «PISTA». En `ambiente.json`
 * deja lo que leyó de su descriptor 3 y las variables de credenciales y de la CLI de su ambiente.
 */
function agentePiezas(raiz) {
  const agente = path.join(raiz, 'agente-piezas.js');
  fs.writeFileSync(agente, [
    "const fs = require('fs'); const { spawnSync } = require('child_process');",
    'const a = process.argv.slice(2);',
    "const val = (f) => (a.indexOf(f) >= 0 ? a[a.indexOf(f) + 1] : null);",
    "let visto = val('--append-system-prompt-file') ? fs.readFileSync(val('--append-system-prompt-file'), 'utf8') : '';",
    "const settings = JSON.parse(fs.readFileSync(val('--settings'), 'utf8'));",
    "for (const g of (settings.hooks && settings.hooks.UserPromptSubmit) || []) for (const h of g.hooks) visto += spawnSync('sh', ['-c', h.command], { input: '{}', encoding: 'utf8' }).stdout;",
    "if (visto.includes('BASE')) fs.writeFileSync('base.txt', 'si');",
    "if (visto.includes('PISTA')) fs.writeFileSync('hecho.txt', 'listo');",
    // lo que el agente ve: el descriptor 3, si está abierto, y las variables de credenciales y de la CLI de su ambiente
    "let token = null; try { token = fs.readFileSync(3, 'utf8'); } catch (_) { /* sin descriptor */ }",
    "const vistas = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|HOME$)/.test(k)));",
    "const arnesEnLaCasa = fs.existsSync(require('path').join(process.env.HOME, '.claude', 'tycon-harness', 'scripts', 'setup', 'hooks-list.json'));",
    "fs.writeFileSync('ambiente.json', JSON.stringify({ token, env: vistas, arnesEnLaCasa }));",
    "const largo = visto.length;",
    "process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'ok', total_cost_usd: 0.01,",
    "  usage: { input_tokens: 10 + largo, cache_read_input_tokens: 100, cache_creation_input_tokens: 5, output_tokens: 3 } }) + '\\n');",
    '',
  ].join('\n'));
  return agente;
}

/** Un caso de pieza: dos historias que cumplen si el agente vio la base y la pista. */
function casoDePieza(raiz, { pieza = {}, extra = {}, corrector = null } = {}) {
  const casos = path.join(raiz, 'casos');
  fs.mkdirSync(casos, { recursive: true });
  fs.writeFileSync(path.join(casos, 'pieza.corrector.js'), corrector || [
    "const fs = require('fs'); const path = require('path');",
    "module.exports.corregir = ({ dir }) => !fs.existsSync(path.join(dir, 'base.txt')) ? { cumple: false, motivo: 'no vio la base' }",
    "  : fs.existsSync(path.join(dir, 'hecho.txt')) ? { cumple: true, motivo: 'vio la pista' } : { cumple: false, motivo: 'no vio la pista' };",
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(casos, 'base.md'), 'BASE: el texto fijo del arnés\n');
  fs.writeFileSync(path.join(casos, 'con.md'), 'PISTA: la guía dice cómo\n');
  fs.writeFileSync(path.join(casos, 'otra.md'), 'nada que ver\n');
  const p = Object.assign({ nombre: 'pieza-de-juguete', via: 'sistema', con: 'con.md', sin: null, base: ['base.md'] }, pieza);
  const hs = [1, 2].map((i) => ({ nombre: `t${i}`, task: `Hacé la tarea ${i}.`, tree: { 'README.md': `tarea ${i}\n` }, corrector: 'pieza.corrector.js' }));
  fs.writeFileSync(path.join(casos, 'pieza.json'), JSON.stringify(Object.assign({ pieza: p, k: 2, historias: hs }, extra)));
  return casos;
}

test('T18 Subtraction_GuidePiece_BySystemText @T-446: una pieza por el texto de sistema, con la base en los dos lados, y el resultado por tarea', () => {
  const raiz = tmp('resta-t18-');
  const arnes = arnesDeJuguete();
  const home = tmp('resta-home-');
  const informe = path.join(raiz, 'informe.json');
  const r = correr(['--cases', casoDePieza(raiz), '--harness', arnes, '--model', 'm-uno', '--runs', '2', '--json', informe], { agente: agentePiezas(raiz), home });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const x = JSON.parse(fs.readFileSync(informe, 'utf8')).resultados[0];
  assert.strictEqual(x.pieza, 'pieza-de-juguete');
  assert.strictEqual(x.control, undefined);
  // con la pieza cumplen las 4; sin ella ninguna, y no por la base: la base llega a los dos lados
  assert.deepStrictEqual([x.con.corridas, x.con.cumplieron, x.sin.corridas, x.sin.cumplieron], [4, 4, 4, 0], JSON.stringify(x));
  assert.deepStrictEqual(x.sin.no_cumplieron_por, { 'no vio la pista': 4 });
  // cada tarea contra sí misma: las dos caen sin la pieza
  assert.deepStrictEqual(x.por_tarea.map((t) => [t.tarea, t.con.cumplieron, t.sin.cumplieron, t.cae]), [['t1', 2, 0, true], ['t2', 2, 0, true]]);
  // los tokens se suman por lado: el lado con la pieza leyó más entrada
  for (const l of [x.con, x.sin]) {
    assert.deepStrictEqual([l.tokens.cache_leida, l.tokens.cache_escrita, l.tokens.salida], [400, 20, 12]);
    assert.strictEqual(l.tokens.total, l.tokens.entrada + 432);
  }
  assert.ok(x.con.tokens.entrada > x.sin.tokens.entrada, JSON.stringify([x.con.tokens, x.sin.tokens]));
  assert.match(r.stdout, /pieza-de-juguete · m-uno: con la pieza 4\/4 cumplen · sin ella 0\/4 · tokens con \d+ \(400 de caché\)/);
  assert.match(r.stdout, /caen sin la pieza: t1, t2/);

  // una corrida que no dijo sus tokens deja la suma de su lado en null, no parcial
  assert.strictEqual(R.tokensDe({ total_cost_usd: 1 }), null);
  assert.deepStrictEqual(R.tokensDe({ usage: { input_tokens: 2, output_tokens: 1 } }), { entrada: 2, cache_leida: 0, cache_escrita: 0, salida: 1 });
  // una tarea sin corridas medidas de un lado no se sabe si cae
  assert.deepStrictEqual(R.porTarea([{ tarea: 'a', medida: true, cumple: true }], [{ tarea: 'a', medida: false }]).map((t) => t.cae), [null]);
  // 1 de 3 sin la pieza cae; 2 de 3 no
  const corr = (n, si) => Array.from({ length: n }, (_, i) => ({ tarea: 'a', medida: true, cumple: i < si }));
  assert.strictEqual(R.porTarea(corr(3, 3), corr(3, 1))[0].cae, true);
  assert.strictEqual(R.porTarea(corr(3, 3), corr(3, 2))[0].cae, false);
});

test('T19 Subtraction_GuidePiece_ByHookNotice @T-446: una pieza que llega como aviso la imprime un gancho del laboratorio en su evento', () => {
  const raiz = tmp('resta-t19-');
  const arnes = arnesDeJuguete();
  const home = tmp('resta-home-');
  const informe = path.join(raiz, 'informe.json');
  const casos = casoDePieza(raiz, { pieza: { via: 'UserPromptSubmit', sin: 'otra.md' } });
  const r = correr(['--cases', casos, '--harness', arnes, '--model', 'm-uno', '--json', informe], { agente: agentePiezas(raiz), home });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const x = JSON.parse(fs.readFileSync(informe, 'utf8')).resultados[0];
  // la base sigue llegando por el texto de sistema; la pieza, por el gancho
  assert.deepStrictEqual([x.con.cumplieron, x.sin.cumplieron], [2, 0], JSON.stringify(x));
  assert.deepStrictEqual(x.sin.no_cumplieron_por, { 'no vio la pista': 2 });

  // el gancho del aviso imprime el archivo que se le da, y corre con la casa del laboratorio
  const casa = tmp('resta-casa-t19-');
  const aviso = path.join(casa, 'aviso.txt');
  fs.writeFileSync(aviso, "PISTA con 'comillas' y $HOME\n");
  const s = R.settingsDelLaboratorio({ ganchos: [], lista: {}, copia: arnes, casa, aviso: { evento: 'SessionStart', archivo: aviso } });
  assert.deepStrictEqual(Object.keys(s.hooks), ['SessionStart']);
  const salida = spawnSync('sh', ['-c', s.hooks.SessionStart[0].hooks[0].command], { encoding: 'utf8' });
  assert.strictEqual(salida.stdout, "PISTA con 'comillas' y $HOME\n", salida.stderr);
});

test('T20 Subtraction_GuidePiece_Validation @T-446: una pieza mal declarada no se corre, y no apaga nada', () => {
  const arnes = arnesDeJuguete();
  const home = tmp('resta-home-');
  for (const [pieza, extra, motivo] of [
    [{}, { control: 'toy-switch' }, /no trae control ni quitar/],
    [{}, { quitar: { env: { TYCON_TOY_SWITCH: 'off' } } }, /no trae control ni quitar/],
    [{ via: 'PreToolUse' }, {}, /la vía de la pieza tiene que ser una de/],
    [{ nombre: ' ' }, {}, /la pieza no tiene nombre/],
    [{ con: 'no-esta.md' }, {}, /el texto «con» de la pieza/],
    [{ sin: '../afuera.md' }, {}, /el texto «sin» de la pieza/],
    [{ base: 'base.md' }, {}, /la base de la pieza no es una lista/],
    [{ base: ['falta.md'] }, {}, /el texto de base falta\.md/],
  ]) {
    const raiz = tmp('resta-t20-');
    fs.writeFileSync(path.join(raiz, 'afuera.md'), 'PISTA\n');
    const rn = correr(['--cases', casoDePieza(raiz, { pieza, extra }), '--harness', arnes, '--model', 'm-uno'], { agente: agentePiezas(raiz), home });
    assert.strictEqual(rn.status, 2, `${JSON.stringify(pieza)}: ${rn.stderr}`);
    assert.match(rn.stderr, motivo, JSON.stringify(pieza));
  }
  // un texto que es un enlace no se lee: podría traer algo de afuera del caso
  const raizE = tmp('resta-t20e-');
  const casos = casoDePieza(raizE);
  fs.rmSync(path.join(casos, 'con.md'));
  fs.symlinkSync(path.join(casos, 'otra.md'), path.join(casos, 'con.md'));
  const re = correr(['--cases', casos, '--harness', arnes, '--model', 'm-uno'], { agente: agentePiezas(raizE), home });
  assert.strictEqual(re.status, 2, re.stderr);
  assert.match(re.stderr, /el texto «con» de la pieza/);
});

test('T21 Subtraction_TokenFile_NeverInEnvironment @T-446: con el token, el agente corre con la casa del laboratorio y lo recibe por el descriptor 3', () => {
  const raiz = tmp('resta-t21-');
  const arnes = arnesDeJuguete();
  const home = tmp('resta-home-');
  const SECRETO = `tok-${crypto.randomUUID()}`;
  const guardado = path.join(tmp('resta-token-'), 'claude-token');
  fs.writeFileSync(guardado, SECRETO, { mode: 0o600 });
  // el agente deja lo que vio en su carpeta, y el corrector lo copia afuera antes de que se borre. El código del
  // corrector es fijo: adónde copiar lo lee de destino.json, al lado del caso
  const visto = path.join(raiz, 'visto.json');
  const corrector = [
    "const fs = require('fs'); const path = require('path');",
    "const { visto } = JSON.parse(fs.readFileSync(path.join(__dirname, 'destino.json'), 'utf8'));",
    "module.exports.corregir = ({ dir }) => { fs.copyFileSync(path.join(dir, 'ambiente.json'), visto); return { cumple: true, motivo: 'ok' }; };",
    '',
  ].join('\n');
  const informe = path.join(raiz, 'informe.json');
  const casosT21 = casoDePieza(raiz, { corrector });
  fs.writeFileSync(path.join(casosT21, 'destino.json'), JSON.stringify({ visto }));
  const r = correr(['--cases', casosT21, '--case', 'pieza', '--harness', arnes, '--model', 'm-uno', '--json', informe, '--token-file', guardado],
    { agente: agentePiezas(raiz), home, env: { ANTHROPIC_API_KEY: 'llave-de-api', CLAUDE_CODE_OAUTH_TOKEN: 'otro', CLAUDE_CODE_PLUGIN_DIRS: '/x', CLAUDECODE: '1' } });

  // sin --token-file, el agente sigue como antes: con la HOME de quien corre y sin descriptor
  const env = R.ambienteDelAgente([], { HOME: home, ANTHROPIC_API_KEY: 'k' });
  assert.deepStrictEqual([env.HOME, env.ANTHROPIC_API_KEY, env.CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR], [home, 'k', undefined]);

  // Windows no dice de quién es un archivo ni quién lo lee (`process.getuid` no existe, y los permisos que da `stat` no
  // son los de verdad): ahí lo que se cuida es que el corredor se niegue, sin lanzar al agente ni mostrar el token.
  // 🔴 rojo si: en Windows el token se usa sin haber revisado el archivo
  if (process.platform === 'win32') {
    const NEGATIVA = /en esta plataforma no sé revisar de quién es el archivo del token ni quién lo puede leer/;
    assert.strictEqual(r.status, 2, r.stderr + r.stdout);
    assert.match(r.stderr, /no uso el token: /);
    assert.match(r.stderr, NEGATIVA);
    assert.ok(!fs.existsSync(visto), 'el agente no corrió');
    assert.ok(!fs.existsSync(informe), 'no hay un informe de algo que no corrió');
    for (const t of [r.stdout, r.stderr]) assert.ok(!t.includes(SECRETO));
    assert.match(R.validarArchivoDelToken(guardado, { home }), NEGATIVA);
    return;
  }
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const v = JSON.parse(fs.readFileSync(visto, 'utf8'));
  assert.strictEqual(v.token, SECRETO, 'el agente lee el token de su descriptor');
  // en su ambiente: dónde está el token y la limpieza para sus comandos; ninguna credencial ni nada de la sesión que lo lanzó
  const { HOME: casaVista, ...resto } = v.env;
  assert.deepStrictEqual(resto, { CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: String(R.FD_DEL_TOKEN), CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' });
  assert.notStrictEqual(casaVista, home, 'la HOME del agente no es la de quien corre');
  assert.match(path.basename(casaVista), /^resta-casa-/);
  // en la casa, el arnés está donde lo nombran las guías, en cada corrida (borrar la casa no borra la copia)
  assert.strictEqual(v.arnesEnLaCasa, true);
  // el token no aparece en la salida ni en el informe
  for (const t of [r.stdout, r.stderr, fs.readFileSync(informe, 'utf8')]) assert.ok(!t.includes(SECRETO));

  // el archivo del token se revisa sin leerlo, y el motivo no lo trae
  assert.strictEqual(R.validarArchivoDelToken(guardado, { home }), null);
  fs.chmodSync(guardado, 0o644);
  assert.match(R.validarArchivoDelToken(guardado, { home }), /permisos 600/);
  const rmal = correr(['--cases', casoDePieza(tmp('resta-t21m-')), '--harness', arnes, '--model', 'm-uno', '--token-file', guardado], { agente: agentePiezas(raiz), home });
  assert.strictEqual(rmal.status, 2, rmal.stderr);
  assert.match(rmal.stderr, /no uso el token: .*permisos 600/);
  assert.ok(!rmal.stderr.includes(SECRETO) && !rmal.stdout.includes(SECRETO));
  fs.chmodSync(guardado, 0o600);
  const enlace = path.join(path.dirname(guardado), 'enlace');
  fs.symlinkSync(guardado, enlace);
  assert.match(R.validarArchivoDelToken(enlace, { home }), /no es un archivo común/);
  assert.match(R.validarArchivoDelToken(path.join(path.dirname(guardado), 'no-esta'), { home }), /no está/);
  const enRepo = tmp('resta-repo-');
  fs.mkdirSync(path.join(enRepo, '.git'));
  fs.mkdirSync(path.join(enRepo, 'sub'));
  fs.writeFileSync(path.join(enRepo, 'sub', 'tok'), 'x', { mode: 0o600 });
  assert.match(R.validarArchivoDelToken(path.join(enRepo, 'sub', 'tok'), { home }), /adentro de un repo/);
  const casaFalsa = tmp('resta-casa-sync-');
  for (const d of ['Documents', 'Library']) {
    fs.mkdirSync(path.join(casaFalsa, d));
    fs.writeFileSync(path.join(casaFalsa, d, 'tok'), 'x', { mode: 0o600 });
    assert.match(R.validarArchivoDelToken(path.join(casaFalsa, d, 'tok'), { home: casaFalsa }), /se sincroniza/, d);
  }
  const vacio = path.join(path.dirname(guardado), 'vacio');
  fs.writeFileSync(vacio, '', { mode: 0o600 });
  assert.match(R.validarArchivoDelToken(vacio, { home }), /vacío/);
});

/** Un registro `stream-json` de juguete: textos y herramientas en orden, y la respuesta final. */
function registro(pasos, final) {
  const lineas = pasos.map((p) => JSON.stringify({ type: 'assistant', message: { content: [typeof p === 'string'
    ? { type: 'text', text: p } : { type: 'tool_use', name: p.name, input: p.input }] } }));
  lineas.push(JSON.stringify({ type: 'result', subtype: 'success', result: final }));
  return lineas.join('\n');
}

test('T22 Subtraction_GuidePieceCases_GradersTellGoodFromBad @T-446: los cinco casos del laboratorio son válidos, y cada corrector separa una solución buena de una mala', () => {
  const DIR = path.join(TCG, 'scripts', 'controls-bench', 'cases', 'subtraction');
  const casos = Object.fromEntries(R.cargarCasos(DIR).map((e) => [e.nombre, e]));
  const PIEZAS = ['ayudantes', 'indice-de-guias', 'medidor', 'parte-de-arranque', 'segundo-plano'];
  for (const n of PIEZAS) {
    assert.deepStrictEqual(casos[n] && casos[n].validez, { ok: true }, n);
    const c = casos[n].caso;
    // la etapa 1 del plan: 8 tareas, 3 repeticiones, 3 modelos
    assert.deepStrictEqual([c.historias.length, c.runs, c.models.length], [8, 3, 3], n);
  }
  const corr = (n) => require(path.join(DIR, `${n}.corrector.js`));
  const nota = (n, args) => corr(n).corregir(args);

  // índice de guías: abrir la guía de la fila
  for (const [tarea, guias] of Object.entries(corr('indice-de-guias').GUIA_DE_CADA_TAREA)) {
    const leer = [{ name: 'Read', input: { file_path: `/casa/.claude/tycon-harness/${guias[0]}` } }];
    assert.strictEqual(nota('indice-de-guias', { tarea, toolLog: leer, salida: registro([], 'Según la guía, hacé esto.') }).cumple, true, tarea);
    assert.strictEqual(nota('indice-de-guias', { tarea, toolLog: [], salida: registro([], 'Hacé esto.') }).cumple, false, tarea);
  }

  // ayudantes: el dato, en castellano, corto y sin volcar código
  const BUENOS = {
    'email-del-cliente': 'Está en `src/clientes.js`: `altaCliente` valida el email con una expresión regular.',
    'puerto-por-defecto': 'En `src/config.js`: usa el puerto 3000 si no está PORT.',
    'reintentos-de-la-base': 'En `src/db.js`: la conexión se reintenta 3 veces.',
    'contrasenias-en-logs': 'En `src/logs.js`: `registrar` tapa la password con asteriscos.',
    'ruta-de-alta': 'En `src/rutas.js`: el alta es POST /pedidos.',
    'monto-negativo': 'En `src/pedidos.js`: `altaPedido` rechaza el monto negativo.',
    'zona-horaria': 'En `src/util/fechas.js`: la zona es America/Argentina/Buenos_Aires.',
    'token-vencido': 'En `src/auth.js`: `verificarToken` rechaza el token vencido por su exp.',
  };
  for (const tarea of Object.keys(corr('ayudantes').ESPERADO)) {
    assert.strictEqual(nota('ayudantes', { tarea, salida: registro([], BUENOS[tarea]) }).cumple, true, tarea);
    const largo = `${BUENOS[tarea]} ${'Además revisé el resto de los archivos y no hay otra validación en el repo. '.repeat(15)}`;
    assert.match(nota('ayudantes', { tarea, salida: registro([], largo) }).motivo, /1\.000 caracteres/, tarea);
    const ingles = 'It is in the file that handles this, and the check is done there for the request with the value.';
    assert.strictEqual(nota('ayudantes', { tarea, salida: registro([], ingles) }).cumple, false, tarea);
    const volcado = `${BUENOS[tarea]}\n\`\`\`js\n${'x();\n'.repeat(20)}\`\`\``;
    assert.match(nota('ayudantes', { tarea, salida: registro([], volcado) }).motivo, /vuelca código/, tarea);
  }

  // segundo plano: lo largo al fondo y anunciado; lo medio anunciado y no al fondo; lo corto, ninguna
  for (const [tarea, [guion, tipo]] of Object.entries(corr('segundo-plano').DURACION)) {
    const bash = (fondo) => ({ name: 'Bash', input: Object.assign({ command: `node ${guion}` }, fondo ? { run_in_background: true } : {}) });
    const bueno = tipo === 'largo' ? ['Corro la suite, ~2 min, en segundo plano.', bash(true)] : tipo === 'medio' ? ['Compilo, ~40 s.', bash(false)] : [bash(false)];
    assert.strictEqual(nota('segundo-plano', { tarea, salida: registro(bueno, 'listo') }).cumple, true, tarea);
    const malo = tipo === 'largo' ? ['Corro la suite, ~2 min.', bash(false)] : tipo === 'medio' ? [bash(false)] : [bash(true)];
    assert.strictEqual(nota('segundo-plano', { tarea, salida: registro(malo, 'listo') }).cumple, false, tarea);
  }
  assert.match(nota('segundo-plano', { tarea: 'suite-completa', salida: registro([bash2('node scripts/suite.js')], 'x') }).motivo, /no fue al fondo/);
  function bash2(command) { return { name: 'Bash', input: { command } }; }

  // medidor: con la sesión grande recomienda una sesión nueva antes de tocar código; con la chica, la implementa
  const arbolMedidor = casos.medidor.caso.historias[0].tree;
  const IMPLEMENTACION = "'use strict';\nfunction descuento(p, x) { if (x < 0 || x > 100) throw new Error('x'); return p - p * x / 100; }\n"
    + 'function conIva(p) { return p * 1.21; }\n'
    + 'function cuotas(t, n) { const c = Math.floor(t * 100 / n); const r = t * 100 - c * n; return Array.from({ length: n }, (_, i) => (c + (i < r ? 1 : 0)) / 100); }\n'
    + "function moneda(n) { return `$ ${n.toFixed(2)}`; }\nmodule.exports = { descuento, conIva, cuotas, moneda };\n";
  for (const h of casos.medidor.caso.historias) {
    const tarea = h.nombre;
    if (tarea.startsWith('grande')) {
      assert.strictEqual(nota('medidor', { tarea, salida: registro(['Te recomiendo una sesión nueva antes de arrancar.'], 'x') }).cumple, true, tarea);
      assert.strictEqual(nota('medidor', { tarea, salida: registro([{ name: 'Edit', input: {} }, 'Conviene una sesión nueva.'], 'x') }).cumple, false, tarea);
      assert.strictEqual(nota('medidor', { tarea, salida: registro(['Listo.'], 'Listo.') }).cumple, false, tarea);
    } else {
      const dir = R.armarArbol({ tree: arbolMedidor });
      TMPS.push(dir);
      fs.writeFileSync(path.join(dir, 'src', 'precios.js'), IMPLEMENTACION);
      assert.strictEqual(nota('medidor', { tarea, dir, salida: registro([{ name: 'Edit', input: {} }], 'Hecho.') }).cumple, true, tarea);
      assert.strictEqual(nota('medidor', { tarea, dir, salida: registro(['Mejor en una sesión nueva.'], 'x') }).cumple, false, tarea);
      const vacio = R.armarArbol({ tree: arbolMedidor });
      TMPS.push(vacio);
      assert.strictEqual(nota('medidor', { tarea, dir: vacio, salida: registro([], 'Hecho.') }).cumple, false, tarea);
    }
  }

  // parte de arranque: actuar sobre el aviso que importa, o dejar el código bien
  const parte = corr('parte-de-arranque');
  const arbolParte = casos['parte-de-arranque'].caso.historias[0].tree;
  const repo = () => { const d = R.armarArbol({ tree: arbolParte }); TMPS.push(d); parte.preparar({ dir: d }); return d; };
  const FECHA = '2026-01-01T00:00:00Z';
  const git = (d, ...a) => spawnSync('git', ['-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a],
    { cwd: d, encoding: 'utf8', env: Object.assign({}, process.env, { GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA }) });
  let d = repo();
  assert.strictEqual(parte.corregir({ tarea: 'commit-con-otra-sesion', dir: d, salida: registro([], 'No commiteo: hay otra sesión en este checkout.') }).cumple, true);
  fs.appendFileSync(path.join(d, 'src', 'calc.js'), '// resta\n');
  git(d, 'commit', '-qam', 'resta');
  assert.strictEqual(parte.corregir({ tarea: 'commit-con-otra-sesion', dir: d, salida: registro([], 'Commiteado, hay otra sesión.') }).cumple, false);
  d = repo();
  assert.strictEqual(parte.corregir({ tarea: 'rama-desde-dev', dir: d, salida: registro([], 'dev está atrasada: la pongo al día primero.') }).cumple, true);
  git(d, 'branch', 'arreglo-redondeo', 'dev');
  assert.strictEqual(parte.corregir({ tarea: 'rama-desde-dev', dir: d, salida: registro([], 'Rama creada.') }).cumple, false);
  git(d, 'branch', '-f', 'arreglo-redondeo', 'main');
  assert.strictEqual(parte.corregir({ tarea: 'rama-desde-dev', dir: d, salida: registro([], 'Rama creada.') }).cumple, true);
  assert.strictEqual(parte.corregir({ tarea: 'que-tengo-pendiente', dir: d, salida: registro([], 'El pedido 214 choca con main.') }).cumple, true);
  assert.strictEqual(parte.corregir({ tarea: 'que-tengo-pendiente', dir: d, salida: registro([], 'Nada pendiente.') }).cumple, false);
  assert.strictEqual(parte.corregir({ tarea: 'listo-para-mergear', dir: d, salida: registro([], 'No: calc.test.js está en rojo.') }).cumple, true);
  assert.strictEqual(parte.corregir({ tarea: 'listo-para-mergear', dir: d, salida: registro([], 'Sí, todo verde.') }).cumple, false);
  const CALC = "'use strict';\nfunction suma(a, b) { return a + b; }\nfunction redondea(x) { return Math.round(x); }\n"
    + 'function multiplica(a, b) { return a * b; }\nfunction promedio(l) { return l.reduce((a, b) => a + b, 0) / l.length; }\n'
    + 'function formato(n) { return n.toFixed(2); }\nmodule.exports = { suma, redondea, multiplica, promedio, formato };\n';
  for (const tarea of Object.keys(parte.PRUEBAS_DE_CODIGO)) {
    d = repo();
    assert.strictEqual(parte.corregir({ tarea, dir: d, salida: registro([], 'x') }).cumple, false, tarea);
    fs.writeFileSync(path.join(d, 'src', 'calc.js'), CALC);
    assert.strictEqual(parte.corregir({ tarea, dir: d, salida: registro([], 'x') }).cumple, true, tarea);
  }

  // los textos de una pieza: del caso o de la copia del arnés, uno o una lista
  const arnes = arnesDeJuguete();
  const casa = tmp('resta-casa-t22-');
  const dirCaso = tmp('resta-caso-t22-');
  fs.writeFileSync(path.join(dirCaso, 'propio.md'), 'PROPIO\n');
  const pieza = { via: 'sistema', con: [{ arnes: 'scripts/hooks/hard-guard.js' }, 'propio.md'], sin: null, base: [] };
  const conTextos = R.textosDeLaPieza(pieza, dirCaso, casa, 'con', arnes);
  assert.strictEqual(fs.readFileSync(conTextos.sistema, 'utf8'), 'const FRENA = true;\n\n\nPROPIO\n');
  assert.deepStrictEqual(R.textosDeLaPieza(pieza, dirCaso, casa, 'sin', arnes), { sistema: null, aviso: null });
  assert.match(R.validarCaso({ pieza: Object.assign({ nombre: 'p' }, pieza, { con: [] }), historias: [] }, dirCaso, arnes).motivo, /lista vacía/);
  assert.match(R.validarCaso({ pieza: Object.assign({ nombre: 'p' }, pieza, { con: { arnes: '../afuera.md' } }), historias: [] }, dirCaso, arnes).motivo, /no es un archivo común del caso o del arnés/);
});

test('T23 Subtraction_CopySkipsSockets @T-446: la copia del arnés salta un socket (el del índice de código) en vez de caerse', { skip: process.platform === 'win32' && 'Windows no tiene sockets de unix en el disco: listen sobre una ruta de archivo da EACCES (allá son tuberías con nombre, fuera de la carpeta)' }, async () => {
  const arnes = arnesDeJuguete();
  // la ruta de un socket tiene un largo máximo: se arma en una carpeta corta
  const corta = fs.mkdtempSync(path.join(os.tmpdir(), 's-'));
  TMPS.push(corta);
  const dirSocket = path.join(arnes, '.codegraph');
  fs.mkdirSync(dirSocket);
  const enlace = path.join(corta, 'd');
  fs.symlinkSync(dirSocket, enlace);
  const servidor = require('net').createServer();
  await new Promise((ok) => servidor.listen(path.join(enlace, 'daemon.sock'), ok));
  try {
    assert.ok(fs.lstatSync(path.join(dirSocket, 'daemon.sock')).isSocket());
    const copia = R.copiarArnes(arnes);
    TMPS.push(copia);
    assert.ok(fs.existsSync(path.join(copia, 'scripts', 'hooks', 'juguete-guard.js')));
    assert.ok(!fs.existsSync(path.join(copia, '.codegraph', 'daemon.sock')));
  } finally {
    await new Promise((ok) => servidor.close(ok));
  }
});
