'use strict';

/**
 * El freno de escrituras por consola partido por responsabilidad (on-bash-write-gate.js y sus módulos `lib/bash-gate-*.js`):
 * el banco de controles da en sus casos los mismos veredictos que antes de partir (T8), el despachador queda debajo del
 * tope (AC 8) y lo que carga de nuevo es sensible (T16).
 *
 * La foto del banco de antes (`fixtures/split-contract/bash-gate-bench-before.json`) es la del freno sin partir: el
 * veredicto de cada caso del banco que nombra el freno, por herramienta («verde» es que el caso da lo que espera). Sin la
 * foto, T8 da rojo sin correr nada. T8 corre a pedido (BASH_GATE_BENCH=1) y mira sólo los casos de la foto: los que se
 * suman al banco después de partir los cuida el banco nocturno. Un caso de la foto que se renombró a propósito va en
 * `RENOMBRADOS`, con su motivo. La foto no se vuelve a grabar: sobre el freno partido lo compararía consigo mismo, y
 * `BASH_GATE_BENCH_RECORD=1` da rojo. La lista de lo que el freno cargaba antes (`bash-gate-requires-before.json`) es la
 * de T16.
 *
 * Correr: cd skills/tycon-pipeline/scripts/tests && HOME=$(mktemp -d) node --test bash-gate-split.test.js < /dev/null
 *
 * Lee los módulos con readdir, sin nombrarlos: para que la prueba de lo tocado la elija al cambiar cualquiera (T-1252),
 * lane-covers: skills/tycon-pipeline/scripts/lib/bash-gate-*.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const LIB = path.join(SCRIPTS, 'lib');
const ROOT = path.resolve(SCRIPTS, '..', '..', '..');
const GATE = path.join(SCRIPTS, 'on-bash-write-gate.js');
const FIXTURES = path.join(__dirname, 'fixtures', 'split-contract');
const FOTO_BANCO = path.join(FIXTURES, 'bash-gate-bench-before.json');
const FOTO_REQUIRES = path.join(FIXTURES, 'bash-gate-requires-before.json');
const GRABAR = process.env.BASH_GATE_BENCH_RECORD === '1';
const TOPE = 90000;

/** Los módulos de la partición del freno. */
const modulos = () => fs.readdirSync(LIB).filter((f) => /^bash-gate-.+\.js$/.test(f)).sort();

/** Los `require` locales de un archivo, como rutas relativas a la carpeta de los guiones del pipeline. */
function requiresLocales(archivo) {
  const texto = fs.readFileSync(archivo, 'utf8');
  const out = new Set();
  const dir = path.dirname(archivo);
  for (const m of texto.matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)) out.add(path.relative(SCRIPTS, path.resolve(dir, m[1])).split(path.sep).join('/'));
  for (const m of texto.matchAll(/require\(path\.join\(__dirname,\s*([^)]*)\)\)/g)) {
    const partes = m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
    if (partes.every((p) => /^[\w.-]+$/.test(p))) out.add(path.relative(SCRIPTS, path.resolve(dir, ...partes)).split(path.sep).join('/'));
  }
  return [...out];
}

/** El veredicto de cada caso del banco que nombra el freno, por herramienta, con una casa de prueba. */
function bancoDelFreno() {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'bash-gate-banco-casa-'));
  const informe = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bash-gate-banco-')), 'informe.json');
  try {
    spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'controls-bench', 'runner.js'), '--tool', 'both', '--only', 'on-bash-write-gate.js', '--json', informe],
      { cwd: ROOT, encoding: 'utf8', input: '', env: { ...process.env, HOME: casa, USERPROFILE: casa }, maxBuffer: 256 * 1024 * 1024 });
    const r = JSON.parse(fs.readFileSync(informe, 'utf8'));
    const veredicto = (t) => (!t ? 'ausente' : t.skipped ? 'salteado' : t.nomedido ? 'no-medido' : t.pass ? 'verde' : 'rojo');
    return Object.fromEntries(Object.entries(r.results || {}).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, { claude: veredicto(v.tools && v.tools.claude), codex: veredicto(v.tools && v.tools.codex) }]));
  } finally {
    fs.rmSync(casa, { recursive: true, force: true });
  }
}

// Los casos de la foto que cambiaron de nombre a propósito después de partir: el nombre nuevo tiene que seguir dando lo
// que su caso espera, como el viejo en la foto. Lo que espera puede haber cambiado, y `por` dice por qué. Uno que
// desaparece sin estar acá es un control que se perdió.
const RENOMBRADOS = {
  'on-bash-write-gate.js::borrar-rama-aceptado-por-duda-frena': { nuevo: 'on-bash-write-gate.js::borrar-rama-con-json-state-pasa',
    por: 'T-411 (ce122ab2d): `gh pr close --delete-branch … --json state` deja de frenar; el caso pasa a exigir que pase' },
};

// 🔴 Falla con: una entrada de RENOMBRADOS que no nombra un caso de la foto, o cuyo nombre nuevo ya es otro caso de la
// foto o no está en el banco: taparía un control perdido sin que nadie lo vea.
test('T8b BashGate_RenamedCasesAreReal — cada renombrado va de un caso de la foto a un caso del banco que no está en la foto', () => {
  const antes = JSON.parse(fs.readFileSync(FOTO_BANCO, 'utf8')).casos;
  const banco = new Set();
  const carpeta = path.join(ROOT, 'scripts', 'controls-bench', 'cases', 'hooks');
  for (const f of fs.readdirSync(carpeta).filter((n) => n.endsWith('.json'))) {
    const j = JSON.parse(fs.readFileSync(path.join(carpeta, f), 'utf8'));
    for (const h of j.hooks || []) for (const c of h.cases || []) banco.add(c.id);
  }
  const mal = Object.entries(RENOMBRADOS).flatMap(([viejo, { nuevo, por }]) => [
    ...(antes[viejo] ? [] : [`${viejo}: no está en la foto`]),
    ...(antes[nuevo] ? [`${nuevo}: ya es un caso de la foto`] : []),
    ...(banco.has(nuevo.split('::')[1]) ? [] : [`${nuevo}: no está en el banco`]),
    ...(por ? [] : [`${viejo}: sin motivo`]),
  ]);
  assert.deepStrictEqual(mal, []);
});

// 🔴 Falla con: un corte que hace que un caso de la foto deje de dar lo que espera (el freno deja pasar o frena distinto),
// o un caso de la foto que desaparece del banco sin estar en RENOMBRADOS.
// Corre a pedido (BASH_GATE_BENCH=1): es el contrato del momento de partir, con una foto de una máquina. De ahí en más
// los veredictos los cuida el banco nocturno contra su línea de base: un caso nuevo del banco no entra en esta prueba, y
// un cambio de veredicto a propósito no deja este caso en rojo para siempre. Mira si cada caso sigue dando lo que espera,
// no lo que espera: un caso editado en su lugar lo cuidan su commit y el banco.
const A_PEDIDO = !GRABAR && process.env.BASH_GATE_BENCH !== '1' && 'el banco del freno contra la foto de antes de partir corre a pedido: BASH_GATE_BENCH=1';
test('T8 BashGate_BenchUnchanged @story-8.163 @ac-8 — los casos del banco del freno dan lo mismo que antes de partir', { timeout: 30 * 60 * 1000, skip: A_PEDIDO }, () => {
  assert.ok(!GRABAR, 'la foto es la del freno sin partir y no se vuelve a grabar: sobre el freno partido lo compararía consigo mismo');
  assert.ok(fs.existsSync(FOTO_BANCO), `falta la foto del banco de antes de partir (${path.relative(ROOT, FOTO_BANCO)}): se recupera del historial de git, no se graba de nuevo`);
  const antes = JSON.parse(fs.readFileSync(FOTO_BANCO, 'utf8')).casos;
  const ahora = bancoDelFreno();
  const distintos = Object.keys(antes).sort()
    .map((k) => [k, RENOMBRADOS[k] ? RENOMBRADOS[k].nuevo : k])
    .filter(([k, hoy]) => JSON.stringify(antes[k]) !== JSON.stringify(ahora[hoy]))
    .map(([k, hoy]) => `${k}${hoy === k ? '' : ` (hoy ${hoy})`}: antes ${JSON.stringify(antes[k])}, ahora ${JSON.stringify(ahora[hoy] || null)}`);
  assert.deepStrictEqual(distintos, [], 'cada caso de la foto sigue dando lo que espera, y ninguno desaparece del banco');
});

// 🔴 Falla con: el freno entero en un solo archivo de más de 90 mil letras, que el propio freno no puede leer entero.
test('BashGate_UnderLimit @story-8.163 @ac-8 — el despachador y cada módulo quedan debajo de 90 mil letras', () => {
  for (const f of [GATE, ...modulos().map((m) => path.join(LIB, m))]) {
    const letras = fs.readFileSync(f, 'utf8').length;
    assert.ok(letras < TOPE, `${path.relative(ROOT, f)}: ${letras} letras (tope ${TOPE})`);
  }
});

/** Una copia del freno con lo que carga (los guiones del pipeline sin sus pruebas, scripts/lib y scripts/setup). */
function copiaDelFreno() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'bash-gate-copia-'));
  const sinPruebas = (src) => !src.split(path.sep).includes('tests');
  fs.cpSync(SCRIPTS, path.join(raiz, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: sinPruebas });
  for (const d of ['lib', 'setup']) fs.cpSync(path.join(ROOT, 'scripts', d), path.join(raiz, 'scripts', d), { recursive: true, filter: sinPruebas });
  return raiz;
}

/** El registro de fallas que quedó en la casa, dondequiera que esté su carpeta del estado ('' si no hay). */
function registroDe(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const t = registroDe(p); if (t) return t; } else if (e.name === 'hook-errors.log') return fs.readFileSync(p, 'utf8');
  }
  return '';
}

function correrCopia(raiz, comando) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'bash-gate-copia-casa-'));
  try {
    const r = spawnSync(process.execPath, [path.join(raiz, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js')], {
      input: JSON.stringify({ session_id: 'ses-partes', cwd: raiz, tool_name: 'Bash', tool_input: { command: comando } }),
      encoding: 'utf8', cwd: raiz, env: { ...process.env, HOME: casa, USERPROFILE: casa }, timeout: 60000,
    });
    r.registro = registroDe(casa);
    return r;
  } finally {
    fs.rmSync(casa, { recursive: true, force: true });
  }
}

// 🔴 Falla con: un nombre dos veces en el module.exports del despachador o de una parte del freno, o un export con otra
// forma (otro renglón, llaves adentro, comentarios) que la prueba no sabría leer.
test('BashGate_ExportsWithoutRepeatedNames — lo que exporta cada parte del freno no nombra dos veces lo mismo', () => {
  // 9/12: al mudar partes a módulos propios, `zonaTocada` quedó dos veces en el module.exports de bash-gate-commands.js
  // (CodeQL: propiedad repetida). Da lo mismo hoy, pero dos entradas con el mismo nombre esconden cuál vale si un día
  // apuntan a cosas distintas
  const repeated = [];
  for (const f of ['on-bash-write-gate.js', ...modulos().map((m) => path.join('lib', m))]) {
    const text = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    // un solo `module.exports = { … };`, sin llaves adentro: con otra forma, rojo con el archivo nombrado
    const m = /^module\.exports\s*=\s*\{([^{}]*)\};?\s*$/m.exec(text);
    assert.ok(m, `${f}: el module.exports no tiene la forma que esta prueba sabe leer ({ a, b, c: d };)`);
    const body = m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const names = body.split(',').map((x) => x.trim().replace(/^\.\.\./, '').split(':')[0].trim()).filter(Boolean);
    const seen = new Set();
    for (const n of names) { if (seen.has(n)) repeated.push(`${f}: ${n}`); seen.add(n); }
  }
  assert.deepStrictEqual(repeated, []);
});

// 🔴 Falla con: un freno que, sin una de sus partes, deja pasar el comando por la red de fallas o se cae sin decir cuál.
test('BashGate_MissingPart_BlocksAndNamesIt @story-8.163 @ac-10 — sin una parte, el freno frena y la nombra', () => {
  const raiz = copiaDelFreno();
  try {
    const entero = correrCopia(raiz, 'ls');
    assert.strictEqual(entero.status, 0, `con todas sus partes, un comando que no escribe pasa (${entero.stderr})`);
    for (const parte of ['bash-gate-net.js', 'bash-gate-targets.js', 'bash-gate-records.js']) {
      const archivo = path.join(raiz, 'skills', 'tycon-pipeline', 'scripts', 'lib', parte);
      const guardado = fs.readFileSync(archivo);
      fs.rmSync(archivo);
      try {
        const r = correrCopia(raiz, 'ls');
        assert.strictEqual(r.status, 2, `sin lib/${parte}, frena (salió ${r.status}: ${r.stderr})`);
        assert.ok(r.stderr.includes(`lib/${parte}`), `sin lib/${parte}, el mensaje la nombra (${r.stderr})`);
        // también la red, que carga antes que la carpeta del estado: el aviso de arranque cuenta las fallas por este renglón
        assert.match(r.registro, new RegExp(`on-bash-write-gate FRENÓ POR FALLA:[\\s\\S]*${parte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
          `sin lib/${parte}, deja su renglón en hook-errors.log (${r.registro.slice(0, 300) || 'vacío'})`);
      } finally {
        fs.writeFileSync(archivo, guardado);
      }
    }
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// 🔴 Falla con: un freno cargado como biblioteca (un aviso que usa sus funciones) que, sin una parte, termina el proceso
// de quien lo carga en vez de tirar un error que ese proceso pueda atrapar.
test('BashGate_MissingPart_AsLibraryThrows @story-8.163 @ac-10 — cargado como biblioteca, sin una parte tira y la nombra', () => {
  const raiz = copiaDelFreno();
  try {
    fs.rmSync(path.join(raiz, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-targets.js'));
    const gate = path.join(raiz, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
    const programa = `try { require(${JSON.stringify(gate)}); console.log('cargó'); } catch (e) { console.log('atrapado: ' + e.message); }`;
    const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'bash-gate-copia-casa-'));
    try {
      const r = spawnSync(process.execPath, ['-e', programa], { encoding: 'utf8', cwd: raiz, env: { ...process.env, HOME: casa, USERPROFILE: casa }, timeout: 60000 });
      assert.strictEqual(r.status, 0, `quien carga el freno sigue vivo (salió ${r.status}: ${r.stderr})`);
      assert.match(r.stdout, /^atrapado: .*lib\/bash-gate-targets\.js/m, `el error se atrapa y nombra la parte (${r.stdout}${r.stderr})`);
    } finally {
      fs.rmSync(casa, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// 🔴 Falla con: un módulo nuevo del freno que no es sensible (un cambio a él pasaría con el ok delegado).
test('T16 Split_BashGateModulesAreSensitive @story-8.163 @ac-16 — lo nuevo que carga el freno partido es sensible', () => {
  const { esSensible } = require(path.join(LIB, 'save-ok.js'));
  const antes = JSON.parse(fs.readFileSync(FOTO_REQUIRES, 'utf8')).requires.map((r) => path.relative(SCRIPTS, path.resolve(SCRIPTS, r)).split(path.sep).join('/'));
  assert.ok(antes.length >= 30, `la foto de antes trae lo que cargaba el freno (${antes.length})`);
  assert.ok(modulos().length > 0, 'hay módulos de la partición del freno (lib/bash-gate-*.js)');
  const archivos = [GATE, ...modulos().map((m) => path.join(LIB, m))];
  const nuevos = [...new Set(archivos.flatMap(requiresLocales))].filter((r) => !antes.includes(r));
  // la ruta resuelta desde la raíz: una pieza de scripts/lib que el freno carga con `../../../` es la de scripts/lib
  const noSensibles = nuevos.filter((r) => !esSensible(path.posix.normalize(`skills/tycon-pipeline/scripts/${r}`))).sort();
  assert.deepStrictEqual(noSensibles, [], 'todo lo nuevo que carga el freno es sensible');
  for (const m of modulos()) assert.ok(esSensible(`skills/tycon-pipeline/scripts/lib/${m}`), `lib/${m} es sensible`);
});

// 🔴 Falla con: cargar la lectura de la entrada (lib/bash-gate-stdin.js) sin mirar que traiga la función. Vacía o sin
//    compilar, el freno no tenía quien leyera el comando y lo dejaba pasar sin mirarlo; tiene que frenar y nombrarla.
test('BashGate_StdinRotaOVacia_Frena — la parte que lee la entrada, vacía o sin compilar, frena y se nombra', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'bash-gate-stdin-rota-'));
  try {
    const copia = path.join(raiz, 'skills', 'tycon-pipeline', 'scripts');
    fs.cpSync(SCRIPTS, copia, { recursive: true, filter: (f) => !f.includes(`${path.sep}tests${path.sep}`) && !f.endsWith(`${path.sep}tests`) });
    const entrada = JSON.stringify({ tool_name: 'Bash', session_id: 'stdin-rota', cwd: raiz, tool_input: { command: 'ls' } });
    for (const roto of ['', 'module.exports = {']) {
      fs.writeFileSync(path.join(copia, 'lib', 'bash-gate-stdin.js'), roto);
      const r = spawnSync(process.execPath, [path.join(copia, 'on-bash-write-gate.js')], { input: entrada, encoding: 'utf8', env: { ...process.env, HOME: raiz, USERPROFILE: raiz } });
      assert.equal(r.status, 2, `${JSON.stringify(roto)}: frena (${r.stderr})`);
      assert.match(r.stderr, /bash-gate-stdin\.js/, `${JSON.stringify(roto)}: dice cuál`);
    }
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});
