'use strict';
/**
 * brakes-growth.test.js — cuánto tarda cada freno según el tamaño de lo que juzga: cada vez que el comando se duplica,
 * cuesta a lo sumo 2,5 veces más (la raíz 2 del plan del dueño, «raíz por causa»).
 *
 * QUÉ CUIDA: un freno que crece con el cuadrado del comando. Con un comando grande (un guion de pruebas leído entero,
 * miles de cuentas, un heredoc largo) no decide antes de su reloj, y el comando no corre o corre sin juicio. Cada caso se
 * arreglaba por su lado (T-1450, T-1539, T-1559, T-1560) y aparecía otro en otra forma o en otro freno. Esta prueba mira
 * la familia entera: todos los frenos, en todas las formas.
 *
 * CÓMO:
 *  - Los frenos salen de scripts/setup/hooks-list.json: cada gancho de antes de una herramienta que frena. Un freno nuevo
 *    entra solo, sin tocar esta prueba.
 *  - A cada freno se le da cada forma que puede juzgar (de comando, de archivo o de texto), armada con k y con k/8
 *    unidades. Se mide el procesador que gastan TODOS sus procesos (en Mac y Linux, un bash que lo lanza y anota con
 *    `times` lo de sus hijos: entran los frenos de shell y lo que cada freno lanza; en Windows, una sonda que cada
 *    proceso de node carga por NODE_OPTIONS), menos lo que gasta con la forma más chica (el arranque). Un caso que no
 *    se midió (0 ms, o el freno no encontró el arnés y salió sin juzgar) falla: nunca pasa por «rápido».
 *  - Los dos largos van separados por tres duplicaciones (T-1736). Lo lineal tarda ~8× (en un freno de node, de 4 a 6×:
 *    el código frío se abarata con el largo) y lo cuadrático, hasta ~64×; el tope es 2,5 por cada duplicación, 15,6×.
 *    Al duplicar una sola vez, lo lineal (2×) quedaba a un 25 % del tope, y el recolector de memoria de una máquina
 *    cargada alcanzaba para pasarlo; así tiene que salir casi el doble. Acá no se cuentan pasos, como en T25 de
 *    bash-write-unresolved-path.test.js: un freno lanza también procesos que no son de node.
 *  - k se duplica hasta que el trabajo pasa TRABAJO_MINIMO_MS, y no antes: lo que crece de más suele arrancar lineal, y
 *    con poco trabajo la parte lineal lo tapa (el heredoc de T-1586 da 8,6× con 4000 renglones y 20× con 8000). Si con
 *    K_RAPIDO no llega a RAPIDO_MS, el freno es rápido en esa forma y pasa; si queda entre los dos, se mide con
 *    K_MAXIMO. Límite: lo que recién empieza a crecer cerca de K_MAXIMO no se ve.
 *  - Un crecimiento de más se confirma antes de fallar, con scripts/tests/lib/growth-ratio.js: vueltas de arranque, k/8
 *    y k seguidas, de la menor medida del arranque y de la mediana de las otras dos. Restar un arranque medido una sola
 *    vez no alcanza: con la máquina cargada, un arranque inflado queda encima de lo chico, el divisor cae al piso de 1 ms
 *    y un freno sano mide más de mil veces.
 *  - Dos frenos de juguete, uno lineal y uno cuadrático, dicen que la medida distingue uno del otro.
 *  - PENDIENTES: los frenos que hoy crecen de más en una forma, con su ficha. La prueba los marca `todo`: se ven en cada
 *    corrida sin poner la suite en rojo, y al arreglarlos se sacan de la lista.
 *
 * stable-data: el reloj de procesador sólo mide cuánto tarda cada freno; ninguna fecha entra en lo que se compara.
 * tmp-de-la-maquina: los `/tmp/…` son texto de los comandos que el freno juzga; ninguno se corre ni escribe ahí.
 *
 * Correr: node --test scripts/tests/brakes-growth.test.js
 *         TYCON_BRAKES_GROWTH_ONLY=<parte del nombre del freno> para uno solo.
 */
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { casaDePrueba } = require('../lib/lab-home.js');
const { crecimientoEstable } = require('./lib/growth-ratio.js');

const RAIZ = path.join(__dirname, '..', '..');
const TOPE_POR_DUPLICACION = 2.5;
const DISTANCIA = 8;
const TOPE = TOPE_POR_DUPLICACION ** Math.log2(DISTANCIA);
const TRABAJO_MINIMO_MS = 3200;
const RAPIDO_MS = 800;
const K_INICIAL = 2000;
const K_RAPIDO = 32000;
const K_MAXIMO = 64000;
const RELOJ_MS = 120000;

// Los frenos que hoy crecen de más, `<archivo del freno>|<forma>` → la ficha que lo arregla.
const PENDIENTES = {
  'on-bash-write-gate.js|heredoc': 'T-1586',
  'on-bash-write-gate.js|palabraLarga': 'T-1587',
  'on-bash-write-gate.js|secretoYCola': 'T-1587',
};

/** Los frenos: cada gancho PreToolUse que frena, con su archivo y las herramientas que mira. */
function frenos() {
  const lista = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'hooks-list.json'), 'utf8')).hooks;
  const out = new Map();
  for (const h of lista) {
    if (h.event !== 'PreToolUse' || h.effect !== 'blocks') continue;
    const archivo = h.spec.startsWith('@tcg:') ? path.join(RAIZ, 'scripts', 'hooks', h.spec.slice(5)) : path.join(RAIZ, 'skills', h.spec);
    const herramientas = String(h.matcher || 'Bash').split('|');
    const previo = out.get(archivo);
    out.set(archivo, { archivo, herramientas: [...new Set([...(previo ? previo.herramientas : []), ...herramientas])] });
  }
  return [...out.values()];
}

// Las formas, por la herramienta que el freno mira. Cada una arma la entrada de la herramienta con k unidades.
const varias = (k, f, sep = '') => Array.from({ length: k }, (_, i) => f(i)).join(sep);
const DE_CONSOLA = {
  sentencias: (k) => varias(k, (i) => `echo a${i} > /tmp/brakes-x${i % 7}`, '; '),
  renglones: (k) => varias(k, (i) => `cp a${i} b${i}`, '\n'),
  variables: (k) => varias(k, (i) => `V${i}=/tmp/v${i}; cat > $V${i}/f`, '; '),
  cuentas: (k) => varias(k, (i) => `v${i}=0; echo $((v${i}++))`, '; '),
  heredoc: (k) => `cat > /tmp/brakes-h <<'EOF'\n${varias(k, (i) => `renglón ${i} con $x y "comillas"`, '\n')}\nEOF`,
  comillas: (k) => `echo ${varias(k, (i) => `"a ${i}" 'b ${i}'`, ' ')}`,
  llaves: (k) => varias(k, (i) => `echo x > /tmp/{a${i},b${i}}`, '; '),
  comodines: (k) => varias(k, (i) => `ls /tmp/brakes-a${i}*`, '; '),
  sustituciones: (k) => varias(k, (i) => `echo $(echo ${i})`, '; '),
  tubos: (k) => `${varias(k, (i) => `echo ${i}`, ' | ')} | cat`,
  cadenas: (k) => `${varias(k, () => 'true', ' && ')} && echo fin`,
  palabraLarga: (k) => `echo ${'a'.repeat(k * 20)}`,
  // una ruta de secretos y después un texto largo: la regla que busca el programa antes de la ruta no recorre lo que sigue
  secretoYCola: (k) => `ls ~/.ssh/ ; echo ${'a'.repeat(k * 20)}`,
};
// el archivo, de código y adentro del repo de juguete: así pasa por los controles que miran código (fuera del repo, saltean)
const DE_ARCHIVO = {
  escribir: (k) => ({ file_path: path.join(casa, 'repo', 'src', 'a.js'), content: varias(k, (i) => `renglón ${i} con \`código\` y $x`, '\n') }),
  editar: (k) => ({ file_path: path.join(casa, 'repo', 'src', 'a.js'), old_string: varias(k, (i) => `viejo ${i}`, '\n'), new_string: varias(k, (i) => `nuevo ${i}`, '\n') }),
};
const DE_TEXTO = {
  texto: (k) => ({ prompt: varias(k, (i) => `paso ${i}: revisá el archivo a${i}.js`, '\n'), description: 'prueba', subagent_type: 'general-purpose',
    message: varias(k, (i) => `renglón ${i}`, '\n'), to: 'nadie', questions: [{ question: varias(k, (i) => `parte ${i}`, ' '), header: 'x', options: [], multiSelect: false }] }),
};

/** Las formas que juzga un freno, como [nombre, herramienta, (k) => entrada de la herramienta]. */
function formasDe(freno) {
  const out = [];
  const consola = freno.herramientas.find((h) => h === 'Bash' || h === 'PowerShell' || h === 'Monitor');
  if (consola) for (const [n, f] of Object.entries(DE_CONSOLA)) out.push([n, 'Bash', (k) => ({ command: f(k) })]);
  const archivo = freno.herramientas.find((h) => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(h));
  if (archivo) out.push(['escribir', 'Write', DE_ARCHIVO.escribir], ['editar', 'Edit', DE_ARCHIVO.editar]);
  const texto = freno.herramientas.find((h) => !['Bash', 'PowerShell', 'Monitor', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(h));
  if (texto) out.push(['texto', texto, DE_TEXTO.texto]);
  return out;
}

// Cómo se mide el procesador. En Mac y Linux, un bash lanza el freno y al final anota con `times` lo que gastaron sus
// hijos: el freno y todo lo que lanza y espera (node, jq, git, un .sh entero). En Windows, sin bash, la sonda: cada
// proceso de node del freno anota, al salir, el procesador que gastó (ms) en el archivo de la corrida.
const CON_BASH = process.platform !== 'win32';
// la envoltura va en un guion propio de la casa de prueba (no `bash -c`): el freno y su programa le llegan como argumentos
const ENVOLTURA = '"$@"; rc=$?; times > "$TYCON_BRAKES_USAGE_FILE"; exit $rc\n';
const SONDA = "const fs=require('fs');process.on('exit',()=>{const u=process.cpuUsage();try{fs.appendFileSync(process.env.TYCON_BRAKES_USAGE_FILE,Math.round((u.user+u.system)/1000)+'\\n')}catch{}});\n";

// La casa de prueba del arnés (scripts/lib/lab-home.js): HOME, repos y git propios, sin ver la máquina
let lab;
let casa;
test.before(() => {
  lab = casaDePrueba('brakes-growth');
  casa = fs.realpathSync(lab.dir);
  fs.mkdirSync(path.join(lab.home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(casa, 'repo'), { recursive: true });
  fs.writeFileSync(path.join(casa, 'sonda.js'), SONDA);
  fs.writeFileSync(path.join(casa, 'envoltura.sh'), ENVOLTURA);
  spawnSync('git', ['init', '-q', path.join(casa, 'repo')], { env: lab.env });
});
test.after(() => { if (lab) lab.limpiar(); });

/** Los milisegundos de procesador de lo que anotó `times`: «0m0.012s 0m0.004s» por renglón (el shell y sus hijos). */
function deTimes(texto) {
  let ms = 0;
  for (const m of texto.matchAll(/(\d+)m(\d+)[.,](\d+)s/g)) ms += Number(m[1]) * 60000 + Number(`${m[2]}.${m[3]}`) * 1000;
  return Math.round(ms);
}

/** El procesador (ms) que gasta el freno con esa entrada, sumado entre sus procesos; Infinity si no termina a tiempo. */
function procesador(freno, herramienta, entrada) {
  return medir(freno, herramienta, entrada).ms;
}

let mediciones = 0;
/** Corre el freno una vez: `{ ms, salida, codigo }` (salida: lo que dijo por stderr; codigo: con qué salió). */
function medir(freno, herramienta, entrada) {
  mediciones += 1;
  const anota = path.join(casa, `cpu-${mediciones}.txt`);
  const json = JSON.stringify({ session_id: 'brakes-growth', cwd: path.join(casa, 'repo'), hook_event_name: 'PreToolUse', tool_name: herramienta, tool_input: entrada });
  const programa = freno.archivo.endsWith('.sh') ? 'bash' : process.execPath;
  const [cmd, args] = CON_BASH ? ['bash', [path.join(casa, 'envoltura.sh'), programa, freno.archivo]] : [programa, [freno.archivo]];
  const r = spawnSync(cmd, args, {
    input: json, encoding: 'utf8', timeout: RELOJ_MS, maxBuffer: 1 << 26, cwd: path.join(casa, 'repo'),
    // TYCON_GUIDES_DIR: el freno carga el arnés de este árbol; sin él, en la casa de juguete no lo encuentra y sale sin juzgar
    // NODE_V8_COVERAGE vacía: se mide el freno, no el medidor de cobertura de la puerta completa. Vacía y no borrada: si
    // falta, Node la vuelve a copiar al proceso hijo
    env: { ...lab.env, TYCON_GUIDES_DIR: RAIZ, TYCON_BRAKES_USAGE_FILE: anota, NODE_V8_COVERAGE: '',
      ...(CON_BASH ? {} : { NODE_OPTIONS: `${lab.env.NODE_OPTIONS || ''} --require ${JSON.stringify(path.join(casa, 'sonda.js'))}`.trim() }) },
  });
  let total = 0;
  try {
    const anotado = fs.readFileSync(anota, 'utf8');
    if (CON_BASH) total = deTimes(anotado); else for (const x of anotado.split('\n')) if (x) total += Number(x);
  } catch { total = 0; }
  fs.rmSync(anota, { force: true });
  if (r.error && r.error.code === 'ETIMEDOUT') return { ms: Infinity, salida: '', codigo: null };
  return { ms: total, salida: String(r.stderr || ''), codigo: r.status };
}

/**
 * Cuánto crece el freno de k/8 a k unidades: `{ k, a, b, veces }`, o `{ rapido: true }` si nunca llega a medirse.
 * `deMas`: cuántas vueltas de confirmación, como mucho, si pasa el tope (un caso ya pendiente no las paga).
 */
function crecimiento(freno, herramienta, armar, deMas = 4) {
  const primera = medir(freno, herramienta, armar(1));
  // un freno que no se midió (la sonda no cargó, `times` no anotó), que no encontró el arnés o que se cayó (un freno sale
  // 0 al dejar pasar y 2 al frenar; otro código es una traza) daría «rápido» sin juzgar
  if (!(primera.ms > 0) || /no encuentro el arnés/.test(primera.salida) || ![0, 2].includes(primera.codigo)) return { sinMedir: true, ms: primera.ms, salida: `salió ${primera.codigo}; ${primera.salida.slice(0, 300)}` };
  // el arranque en frío tarda más que los siguientes, y un arranque de más achica lo corto
  const arranques = [primera.ms, procesador(freno, herramienta, armar(1)) || Infinity];
  const base = Math.min(...arranques);
  // para elegir el largo alcanza una medida suelta: la carga sólo cambia cuál k se mide, no el veredicto
  const crudo = (k) => procesador(freno, herramienta, armar(k));
  let k = K_INICIAL;
  let medidaK = crudo(k);
  const trabajo = (ms) => Math.max(ms - base, 1);
  // lejos del mínimo se salta de a cuatro: hasta lo cuadrático (16×) queda cerca, y se ahorran corridas
  while (trabajo(medidaK) < TRABAJO_MINIMO_MS && k < K_RAPIDO) { k = Math.min(K_RAPIDO, k * (trabajo(medidaK) < TRABAJO_MINIMO_MS / 16 ? 4 : 2)); medidaK = crudo(k); }
  if (trabajo(medidaK) < RAPIDO_MS) return { rapido: true, k, b: trabajo(medidaK) };
  if (trabajo(medidaK) < TRABAJO_MINIMO_MS) { k = K_MAXIMO; medidaK = crudo(k); }
  // el veredicto: una vuelta de arranque, k/8 y k (con lo ya medido), y si pasa el tope, vueltas de más con la menor
  // medida del arranque y la mediana de las otras dos (scripts/tests/lib/growth-ratio.js)
  const r = crecimientoEstable({
    medir: (n) => crudo(n), arranque: 1, chico: k / DISTANCIA, grande: k, tope: TOPE, vueltas: 0, deMas,
    previas: { arranque: arranques, chico: [crudo(k / DISTANCIA)], grande: [medidaK] },
  });
  return { k, a: r.chico, b: r.grande, veces: r.veces, vueltas: r.vueltas };
}

const SOLO = process.env.TYCON_BRAKES_GROWTH_ONLY || '';
for (const freno of frenos()) {
  const nombre = path.basename(freno.archivo);
  if (SOLO && !nombre.includes(SOLO)) continue;
  if (freno.archivo.endsWith('.sh') && process.platform === 'win32') continue;
  for (const [forma, herramienta, armar] of formasDe(freno)) {
    const pendiente = PENDIENTES[`${nombre}|${forma}`];
    test(`Freno_${nombre}_${forma}_DuplicarCuestaAloSumo${TOPE_POR_DUPLICACION}x`, pendiente ? { todo: pendiente } : {}, () => {
      assert.ok(fs.existsSync(freno.archivo), `el freno de la lista existe: ${freno.archivo}`);
      const c = crecimiento(freno, herramienta, armar, pendiente ? 0 : 4);
      assert.ok(!c.sinMedir, `${nombre}, ${forma}: no se midió (procesador ${c.ms} ms; dijo: ${c.salida || 'nada'}) — un caso sin medir no pasa`);
      if (c.rapido) return;
      assert.ok(c.veces <= TOPE, `${nombre}, ${forma}: con ${c.k / DISTANCIA} unidades gasta ${c.a} ms y con ${c.k}, ${c.b} ms (${c.veces.toFixed(2)}×, tope ${TOPE.toFixed(1)}×, ${c.vueltas} vueltas)`);
    });
  }
}

// 🔴 Falla con: una medida que deja pasar lo cuadrático, o que da por cuadrático lo lineal. Los dos frenos de juguete leen
// el comando y dan, por cada sentencia, una cantidad fija de vueltas o una que crece con el comando.
test('FrenosDeJuguete_LoCuadraticoPasaElTopeYLoLinealNo', (t) => {
  const deJuguete = (nombre, vueltas) => {
    const archivo = path.join(casa, `${nombre}.js`);
    fs.writeFileSync(archivo, `const n = JSON.parse(require('fs').readFileSync(0, 'utf8')).tool_input.command.split('; ').length;
let x = 0;
for (let i = 0; i < n; i++) for (let j = 0, m = ${vueltas}; j < m; j++) x = (x + j) % 1021;
process.exitCode = x < 0 ? 2 : 0;
`);
    const c = crecimiento({ archivo }, 'Bash', (k) => ({ command: DE_CONSOLA.sentencias(k) }));
    assert.ok(c.veces > 0, `${nombre}: se midió (${JSON.stringify(c)})`);
    const dice = `${nombre}: con ${c.k / DISTANCIA} unidades gasta ${c.a} ms y con ${c.k}, ${c.b} ms (${c.veces.toFixed(2)}×, tope ${TOPE.toFixed(1)}×)`;
    t.diagnostic(dice);
    return { ...c, dice };
  };
  const lineal = deJuguete('lineal', '200000');
  assert.ok(lineal.veces <= TOPE, lineal.dice);
  const cuadratico = deJuguete('cuadratico', 'n * 8');
  assert.ok(cuadratico.veces > TOPE, `tiene que pasar el tope: ${cuadratico.dice}`);
});

// La lista de frenos no puede quedar vacía: si cambia la forma de hooks-list.json, la prueba no mediría nada
test('LaListaDeFrenos_NoEstaVacia', () => {
  const f = frenos();
  assert.ok(f.length >= 10, `se leen los frenos de hooks-list.json: ${f.length}`);
  assert.ok(f.some((x) => /on-bash-write-gate\.js$/.test(x.archivo)), 'el freno de escrituras está en la lista');
});
