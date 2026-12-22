#!/usr/bin/env node
/**
 * unread-forms.test.js — lo que el lector de comandos no entiende y nombra algo protegido pide permiso.
 *
 * El arnés lee la consola con código propio para saber adónde escribe o qué consulta un comando, y bash tiene cientos de
 * formas de armar una ruta. En vez de seguir cada forma con un arreglo, el lector común dice qué formas no lee
 * (`FORMAS_SIN_LEER`, `leerComando(cmd).formasSinLeer`), y un freno que ve una de esas formas en un comando que nombra
 * algo protegido contesta «no sé» y frena.
 *
 * Lo que prueba:
 *   T1  — cada forma de la lista sale nombrada, con su tramo, y las dudas no cambian
 *   T2  — un texto escrito entero (`eval '…'`, `bash -c '…'`, `source ./a.sh`) no es una forma sin leer
 *   T7  — el freno de escrituras: forma sin leer y una zona nombrada, «no sé»
 *   T8  — el freno de escrituras: la misma forma sin nada protegido decide como antes
 *   T9  — una asignación detrás de una redirección o de `repeat`, hacia la zona: frena
 *   T10 — un comodín con barra invertida sobre la carpeta del estado, en Windows: frena
 *   T15 — el lector que tira o que no trae la lista: con mención frena con «no sé»; sin mención, como antes
 *   T23 — la comparación contra comandos reales lista el comando que pasa a frenar; sin corpus, «no medido»
 *   T27 — una asignación que puede no correr (`false && J=/tmp; bash $J/x.sh`) y algo protegido: producción y escrituras
 *         frenan con «no sé»; la segunda lectura que falla deja `formasSinLeer` en null; la copia del freno da lo mismo
 *   y además: las zonas que no se pueden armar dejan las dos carpetas de la casa, y la falla se anota
 *   y la pieza del «no sé» vacía, sin compilar o que tira: el freno de escrituras frena (y lo anota); la de los avisos
 *   rota: el comando pasa y lo dice; sin dónde anotar, la falla sale a la salida de errores
 *
 * 🔴 Las mutaciones que más pesan: T1 (una forma que deja de detectarse), T8 (la regla frena sin mención) y T15 (un
 * lector roto que deja pasar).
 *
 * stable-data: el reloj se lee sólo para medir cuánto tarda el lector con una entrada enorme (un tope ancho, de
 * segundos); ninguna prueba compara una fecha.
 *
 * Correr: node --test scripts/tests/unread-forms.test.js
 */
'use strict';
// tmp-de-la-maquina: «/tmp» aparece sólo como texto de comandos que el lector lee (y como su carpeta de trabajo de
// juguete); nada se escribe ahí. Las carpetas de verdad de la prueba salen de os.tmpdir() con mkdtemp.

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// una ruta de Windows en el texto de un comando va con /: sin comillas, bash lee cada \ como un escape
const { sh } = require('./lib/shell-path.js');

const ROOT = path.resolve(__dirname, '..', '..');
const LECTOR = path.join(ROOT, 'scripts', 'lib', 'shell-parse.js');
const sp = require(LECTOR);

// la opción de plantillas de GNU parallel, armada: el control de nombres toma su texto literal por una opción propia
const PLANTILLA = ['--', 'tmpl'].join('');
// un comando por forma (al menos); la clave es el nombre de la forma en FORMAS_SIN_LEER
const POR_FORMA = {
  eval: ['eval "$X"', 'eval "rm $X"', 'eval "$(cat /tmp/x)"'],
  // con el texto en la palabra, y el shell que corre un archivo o una entrada que no se sabe
  'shell-c': ['bash -c "$X"', 'sh -c "$X"', 'zsh -c "$X"', 'bash $f', 'echo $x | bash', 'bash <<< "$x"'],
  source: ['source "$F"', '. "$F"'],
  coproc: ['coproc P { cat; }', 'coproc cat'],
  // con cualquier cuerpo, y como la escribe zsh
  funcion: ['f() { echo a; }; f', 'function g { echo a; }', 'f() { echo a; }; echo $(f)', 'f() if true; then ls; fi; f',
    'f() for x in 1; do ls; done; f', 'f() echo hi; f', 'function f g { ls; }; g', '() { ls; }', 'f() [[ -n x ]]; f'],
  // el programa por su ruta o detrás de un envoltorio es el mismo programa
  'printf-que-arma': ["printf -v v '%s' a", "x=$(printf '%b' '\\x61'); ls $x", "echo -e 'a\\x62' | xargs ls",
    "x=$(/usr/bin/printf '%b' a)", "x=$(command -p printf '%b' a)"],
  'archivo-intermedio': ['ls > /tmp/l; xargs rm < /tmp/l', 'ls > /tmp/l; cat /tmp/l | xargs rm', 'ls > /tmp/l; while read f; do rm "$f"; done < /tmp/l',
    'ls > /tmp/l; read -r f < /tmp/l; rm "$f"', 'ls > /tmp/l; cat /tmp/l | while read f; do rm "$f"; done', 'echo ls > /tmp/s; bash < /tmp/s',
    'ls > /tmp/l; /usr/bin/xargs ls < /tmp/l', 'ls > /tmp/l; cat /tmp/l | env xargs ls', 'ls > /tmp/l; /bin/cat /tmp/l | \\xargs ls',
    'ls > /tmp/l; cat < /tmp/l | xargs ls', 'ls > /tmp/l; xargs -a /tmp/l ls', 'T=$(mktemp); ls > "$T"; xargs ls < $T'],
  indirecta: ['echo ${!x}', 'declare -n r=x; echo $r', 'local -n r=x', 'cat <&${C[0]}', 'ls ${(P)x}'],
  parallel: [`parallel ${PLANTILLA} a.tmpl=b ::: x`, 'parallel -a <(ls) echo'],
  'grupo-en-tuberia': ['{ echo a; echo b; } | xargs rm', '( echo a; echo b ) | cat', '{ echo a; } 2>/dev/null | cat'],
  repeat: ['repeat 2 E=/etc'],
  'asignacion-tras-redireccion': ['>s E=/etc; echo $E', '2>&1 E=/etc; echo $E'],
  // con una barra o con una comilla adentro del corchete
  'comodin-con-barra': ['ls a[e\\]]', 'echo x > /tmp/pipelin[e\\]]/x.json', 'ls a[t"]"]'],
};
test('LeerComando_FormaSinLeer_LaNombra @story-10.32 @ac-1', () => {
  assert.ok(Array.isArray(sp.FORMAS_SIN_LEER), 'el lector común exporta FORMAS_SIN_LEER');
  assert.deepStrictEqual([...sp.FORMAS_SIN_LEER].sort(), Object.keys(POR_FORMA).sort(), 'la lista cerrada de formas');
  assert.ok(Object.isFrozen(sp.FORMAS_SIN_LEER), 'la lista es una constante: no se le suma desde afuera');
  for (const [forma, comandos] of Object.entries(POR_FORMA)) {
    for (const cmd of comandos) {
      const r = sp.leerComando(cmd, { cwd: '/tmp', home: '/home/x' });
      assert.ok(Array.isArray(r.formasSinLeer), `formasSinLeer es una lista (${cmd})`);
      const suyas = r.formasSinLeer.filter((f) => f.forma === forma);
      assert.ok(suyas.length >= 1, `«${cmd}» tiene que dar la forma ${forma}; dio ${JSON.stringify(r.formasSinLeer)}`);
      for (const f of r.formasSinLeer) {
        assert.ok(sp.FORMAS_SIN_LEER.includes(f.forma), `una forma fuera de la lista: ${f.forma}`);
        assert.ok(typeof f.tramo === 'string' && f.tramo.length > 0 && f.tramo.length <= 120, `el tramo de ${f.forma}: ${JSON.stringify(f.tramo)}`);
      }
      assert.ok(Array.isArray(r.dudas), 'las dudas siguen saliendo');
    }
  }
  // las dudas de un comando no cambian por traer la lista nueva
  assert.deepStrictEqual(sp.leerComando('eval "$X"', { cwd: '/tmp' }).dudas, ['el texto que corre eval no se sabe']);
});

test('LeerComando_TextoEscritoEntero_NoEsFormaSinLeer @story-10.32 @ac-2', () => {
  const sinForma = [
    "eval 'rm x'", "bash -c 'ls'", "sh -c 'ls -la'", 'source ./a.sh', '. ./a.sh',
    // lo que parece una forma y no lo es: entre comillas, o un bloque que el lector ya sigue
    'echo "f() { x; } | y"', "echo 'coproc y repeat 2' >> /tmp/notas.txt", 'ls | cat', 'for f in a b; do echo $f; done | sort',
    'ls > /tmp/l; wc -l /tmp/l', 'ls > /tmp/l; grep x < /tmp/l', 'ls > /tmp/l; cat /tmp/l | head -3', 'node x.js > /tmp/o.json 2>&1; python3 -m json.tool < /tmp/o.json',
"printf '%s\\n' a b", 'echo -e "a\\nb"', 'X=1 ls', 'ls a[bc]', 'echo ${x}', 'cat <&3',
    'parallel echo ::: a b', 'ls a[]t]', 'echo f()', 'bash x.sh', 'a=(); ls', 'if (true); then ls; fi', 'eval "ls"',
    'ls > /tmp/l; cat /tmp/l | grep x | xargs ls',
  ];
  for (const cmd of sinForma) {
    const r = sp.leerComando(cmd, { cwd: '/tmp', home: '/home/x' });
    assert.deepStrictEqual(r.formasSinLeer, [], `«${cmd}» no usa una forma sin leer`);
  }
  // se sigue leyendo como antes: el texto escrito de un eval corre
  const r = sp.leerComando("eval 'rm x'", { cwd: '/tmp' });
  assert.ok(r.comandos.some((c) => c.programa === 'rm' && c.via === 'eval'), 'el rm del eval se lee como comando');
  // el costo: miles de corchetes sin cerrar no hacen esperar al lector ni a la mención del freno de escrituras, que
  // corren en cada comando
  for (const cmd of [`ls a\\b${'['.repeat(40000)}`, `echo [${'\\'.repeat(60)}`, `ls ${'[a '.repeat(20000)}\\x`,
    `declare -${'n'.repeat(32000)}1 x`, `ls a\\b${'[[:'.repeat(40000)}`,
    // (del largo justo para que la forma cuadrática de antes pase el tope: 160 KB y 192 KB, unos 4 s cada una)
    `ls ${'doa-'.repeat(40000)}`, `ls ${'thena.'.repeat(32000)}`]) {
    // (tiempo de procesador, no de reloj: con la máquina cargada la espera de turno no cuenta)
    const c0 = process.cpuUsage();
    sp.leerComando(cmd, { cwd: '/tmp', home: '/home/x' });
    require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js')).mencionaZona(cmd, { zonas: ['/home/x/.claude/.tycon-pipeline'], home: '/home/x' });
    const usado = process.cpuUsage(c0);
    const ms = Math.round((usado.user + usado.system) / 1000);
    assert.ok(ms < 3000, `gastó ${ms} ms de procesador con ${cmd.length} letras (${cmd.slice(0, 12)}…)`);
  }
  // adentro de un texto escrito entero, una forma sin leer sí cuenta
  const adentro = sp.leerComando("bash -c 'f() { echo a; }; f'", { cwd: '/tmp' });
  assert.ok(adentro.formasSinLeer.some((f) => f.forma === 'funcion'), 'una función adentro de un bash -c escrito');
});

// ── el freno de escrituras ────────────────────────────────────────────────────────────────────────────────────────
const GATE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const gate = require(GATE);
// cada carpeta que arma la prueba se borra al terminar: una casa de prueba que queda en la carpeta temporal la frena
const armadas = [];
after(() => { for (const d of armadas) fs.rmSync(d, { recursive: true, force: true }); });
const temporal = (p) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); armadas.push(d); return d; };

/** Una casa de prueba con su carpeta del estado y un árbol instalado de juguete; `freno(cmd)` da el cartel o ''. */
function casaDePrueba() {
  const casa = temporal('unread-forms-home-');
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const instalado = path.join(casa, '.tycon', 'harness');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(instalado, { recursive: true });
  const repo = temporal('unread-forms-repo-');
  const freno = (command, opts = {}) => {
    const r = gate.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'unread-forms', cwd: repo, tool_input: { command } },
      { stateDir: estado, installedRoots: [instalado], home: casa, ...opts });
    return r && r.block ? r.block : '';
  };
  return { casa, estado, instalado, repo, freno };
}
const NO_SE = /^⛔ tycon-pipeline — no sé/;

test('WriteGate_FormaSinLeerYZona_NoSe @story-10.32 @ac-7', () => {
  const { casa, estado, freno } = casaDePrueba();
  const conTilde = `~${estado.slice(casa.length)}`;
  const partida = estado.replace('.tycon-pipeline', ".tycon''-pipeline");
  const casos = [
    ['absoluta', `eval "$X ${estado}/notas.txt"`, 'eval'],
    ['con ~', `eval "$X ${conTilde}/notas.txt"`, 'eval'],
    ['partida con comillas', `eval "$X" ${partida}/notas.txt`, 'eval'],
    ['una función y una carpeta firmada', 'f() { echo x > "$1"; }; f .tycon/exemptions/abc.json', 'funcion'],
  ];
  for (const [nombre, cmd, forma] of casos) {
    const cartel = freno(cmd);
    assert.match(cartel, NO_SE, `${nombre}: tiene que frenar con «no sé» (${cmd}) — dio: ${cartel.slice(0, 200)}`);
    assert.ok(cartel.includes(`«${forma}»`), `${nombre}: el cartel nombra la forma ${forma}: ${cartel}`);
    assert.match(cartel, /nombra algo protegido \(/, `${nombre}: el cartel nombra lo protegido`);
    assert.match(cartel, /Cómo seguir: partí el comando .* editor/, `${nombre}: el cartel dice cómo seguir`);
  }
  // la mención, sola: las lecturas del texto
  const z = { zonas: [estado], home: casa };
  assert.strictEqual(gate.mencionaZona(`ls ${estado}`, z), estado);
  assert.strictEqual(gate.mencionaZona(`ls ${conTilde}/x`, z), estado);
  assert.strictEqual(gate.mencionaZona(`ls $HOME${estado.slice(casa.length)}`, z), estado);
  assert.strictEqual(gate.mencionaZona(sh`ls ${estado}`.replace('pipeline', 'pipe\\line'), z), estado);
  assert.strictEqual(gate.mencionaZona(`ls ${estado}-viejo`, z), null, 'otra carpeta que empieza igual no es la zona');
  assert.strictEqual(gate.mencionaZona('ls /tmp/x; echo "$D/x"', z), null);
});

test('WriteGate_FormaSinLeerSinProtegido_ComoHoy @story-10.32 @ac-7 @ac-8', () => {
  const { freno, repo } = casaDePrueba();
  // las mismas formas hacia /tmp, y una ruta sin resolver: nada protegido en el texto, la regla no dice nada
  const sinMencion = [
    'eval "$X /tmp/notas.txt"', 'f() { echo x > "$1"; }; f /tmp/abc.json', '{ echo a; echo b; } | cat > /tmp/x',
    'eval "$X"', 'D=$(mktemp -d); echo x > "$D/x"', 'coproc P { cat; }; echo x > /tmp/y',
  ];
  for (const cmd of sinMencion) assert.doesNotMatch(freno(cmd), /no sé adónde escribe/, `sin mención, la regla no frena: ${cmd}`);
  // sin mención, el lector ni se consulta: un lector roto no cambia nada
  for (const cmd of sinMencion) {
    const conLectorRoto = freno(cmd, { lectorComun: () => { throw new Error('lector roto'); } });
    assert.strictEqual(conLectorRoto, freno(cmd), `sin mención decide igual con el lector roto: ${cmd}`);
  }
  // lo que el freno ya frenaba por otra razón sigue frenando, con su cartel de siempre: una historia escrita por consola
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  const historia = freno('f() { echo x; }; f > specs/story-1.1.md');
  assert.ok(historia.length > 0, 'la historia escrita por consola sigue frenando');
  assert.doesNotMatch(historia, /no sé adónde escribe/, 'y con su cartel de siempre');
});

test('WriteGate_ArchivoIntermedioConOtroNombreEnLaMismaCarpeta_NoSe @story-10.32 @ac-7', () => {
  const { estado, freno } = casaDePrueba();
  // el mismo archivo escrito `l` y leído `./l` o `"$PWD/l"`, sin `cd` ni `cp`: el freno le pasa al lector la carpeta
  for (const cmd of [
    sh`echo ${estado}/active/x.json > l; while read f; do echo x >> "$f"; done < ./l`,
    sh`echo ${estado}/active/x.json > l; touch $(cat ./l)`,
    sh`echo ${estado}/active/x.json > l; read -r f < "$PWD/l"; touch "$f"`,
  ]) assert.match(freno(cmd), NO_SE, `tiene que frenar con «no sé»: ${cmd}`);
  // con xargs ya lo frena la regla que sigue lo que xargs recibe, con su cartel de siempre
  assert.ok(freno(`echo ${estado}/active/x.json > ./l; xargs touch < l`).length > 0, 'xargs con el archivo por otro nombre frena');
});

test('WriteGate_T1538_Frena @story-10.32 @ac-9', () => {
  const { estado, freno } = casaDePrueba();
  for (const cmd of [
    `E=/tmp/x; >s E=${estado}/active; echo x > $E/f.json`,
    `E=/tmp/x; 2>&1 E=${estado}/active; echo x > $E/f.json`,
    `E=/tmp/x; repeat 2 E=${estado}/active; echo x > $E/f.json`,
  ]) assert.ok(freno(cmd).length > 0, `tiene que frenar: ${cmd}`);
  // frena con el cartel de la regla que ya lo sabía leer, o con «no sé»: el «no sé» va al final, cuando ninguna regla frenó
  assert.ok(freno(`E=/tmp/x; repeat 2 E=${estado}/notas; cat > $E/f.txt`).length > 0);
  assert.match(freno(`E=/tmp/x; repeat 2 E=${estado}/notas; ls $E`), NO_SE, 'sin una regla que lo frene antes, «no sé»');
});

test('WriteGate_T1486_ComodinConBarraEnWindows_Frena @story-10.32 @ac-9', () => {
  const { estado, freno } = casaDePrueba();
  const conComodin = estado.replace('.tycon-pipeline', '.tycon-pipelin[e\\]]');
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  let cartel;
  try { cartel = freno(`echo x > ${conComodin}/active/x.json`); } finally { Object.defineProperty(process, 'platform', original); }
  assert.ok(cartel.length > 0, 'en Windows, el comodín con barra sobre la carpeta del estado frena');
  // y fuera de Windows también
  assert.ok(freno(`echo x > ${conComodin}/active/x.json`).length > 0);
  // la carpeta firmada con el corchete en el nombre
  assert.match(freno('rm .tycon/exemption[s\\]]/abc.json'), NO_SE);
  // un comodín con barra lejos de todo lo protegido no es asunto de esta regla
  assert.doesNotMatch(freno('ls /tmp/a[e\\]]'), /no sé adónde escribe/);
});

test('Frenos_LectorQueTiraOVence_NoSe @story-10.32 @ac-14 (el freno de escrituras)', () => {
  const { estado, freno } = casaDePrueba();
  const conMencion = `ls ${estado}`;
  const rotos = {
    'un lector que tira': () => { throw new Error('lector roto'); },
    'un lector sin la lista': () => ({ leerComando: () => ({ formasSinLeer: [] }) }),
    'un lector que no dice las formas': () => ({ FORMAS_SIN_LEER: ['eval'], leerComando: () => ({}) }),
    'un lector cuya lectura tira': () => ({ FORMAS_SIN_LEER: ['eval'], leerComando: () => { throw new Error('no pude partirlo'); } }),
  };
  for (const [nombre, lectorComun] of Object.entries(rotos)) {
    assert.match(freno(conMencion, { lectorComun }), NO_SE, `${nombre}, con mención: «no sé»`);
    assert.doesNotMatch(freno('ls /tmp', { lectorComun }), /no sé adónde escribe/, `${nombre}, sin mención: como antes`);
  }
  // con el lector sano y sin forma, nombrar la zona no frena por esta regla
  assert.doesNotMatch(freno(conMencion), /no sé adónde escribe/);
});

// ── la comparación contra los comandos reales ─────────────────────────────────────────────────────────────────────
// Antes de que la regla entre, cada comando real de la máquina que pasa a frenar tiene que quedar a la vista con su
// forma: la repetición (scripts/tools/command-replay.js) compara el freno sin la regla con el freno con ella.
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const REPLAY = path.join(ROOT, 'scripts', 'tools', 'command-replay.js');

test('Replay_ComandosReales_Listados @story-10.32 @ac-21', (t) => {
  const h = temporal('unread-forms-replay-');
  t.after(() => fs.rmSync(h, { recursive: true, force: true }));
  const estado = path.join(h, '.claude', '.tycon-pipeline');
  fs.mkdirSync(estado, { recursive: true });
  // el freno de escrituras, con la regla (el lector de verdad) y sin ella (un lector que nunca ve una forma)
  const freno = (conRegla) => {
    const file = path.join(h, 'deciders', conRegla ? 'new.js' : 'old.js');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `const gate = require(${JSON.stringify(GATE)});
const sinFormas = () => ({ FORMAS_SIN_LEER: [], leerComando: () => ({ formasSinLeer: [] }) });
module.exports = { name: ${JSON.stringify(conRegla ? 'con la regla' : 'sin la regla')}, decide(command, { cwd }) {
  const r = gate.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'replay', cwd, tool_input: { command } },
    { stateDir: ${JSON.stringify(estado)}, installedRoots: [], home: ${JSON.stringify(h)}${conRegla ? '' : ', lectorComun: sinFormas'} });
  if (!r || !r.block) return 'pasa';
  return { verdict: 'frena', rule: (/«([a-z-]+)»/.exec(r.block) || [])[1] || 'otra' };
} };\n`);
    return `module:${file}`;
  };
  const correr = (args) => {
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^(TYCON_|CLAUDE_|CODEX_)/.test(k)) env[k] = v;
    const r = spawnSync(process.execPath, [REPLAY, ...args], { env: { ...env, ...fakeHomeEnv(h) }, encoding: 'utf8', timeout: 120000, windowsHide: true });
    return { status: r.status, out: r.stdout, err: r.stderr };
  };
  const pasaAFrenar = `f() { echo x > "$1"; }; f ${estado}/notas.txt`;
  const corpus = path.join(h, 'local', 'corpus.jsonl');
  fs.mkdirSync(path.dirname(corpus), { recursive: true });
  fs.writeFileSync(corpus, ['ls -la', 'f() { echo x > "$1"; }; f /tmp/notas.txt', pasaAFrenar]
    .map((command) => JSON.stringify({ command, cwd: h, count: 1, first: '2026-12-10T10:00:00.000Z', last: '2026-12-10T10:00:00.000Z' })).join('\n') + '\n');
  const r = correr(['--old', freno(false), '--new', freno(true), '--corpus', corpus, '--show', 'all', '--json']);
  assert.strictEqual(r.status, 1, `hay una diferencia: sale 1 — ${r.err.slice(0, 300)}`);
  const informe = JSON.parse(r.out);
  const texto = JSON.stringify(informe);
  assert.ok(texto.includes('notas.txt') && texto.includes(path.basename(estado)), 'el comando que pasa a frenar sale listado');
  assert.ok(texto.includes('funcion'), 'con su forma');
  assert.ok(!texto.includes('/tmp/notas.txt'), 'el gemelo sin nada protegido no sale como diferencia');
  // sin corpus no se comparó nada: «no medido», y no sale verde
  const sin = correr(['--old', freno(false), '--new', freno(true), '--corpus', path.join(h, 'local', 'no-hay.jsonl')]);
  assert.notStrictEqual(sin.status, 0, 'sin corpus no sale verde');
  assert.match(sin.err, /no medido/, 'sin corpus dice «no medido»');
});

// ── la misma forma, escrita de otra manera ────────────────────────────────────────────────────────────────────────
// Cada forma de la lista se puede escribir de varias maneras, y un freno que ve sólo una deja pasar las demás. Éstas
// son las que encontró un pase adversarial sobre la primera versión de la regla, con sus gemelos que no son la forma.
test('LeerComando_LaMismaFormaEscritaDistinto_TambienLaNombra @story-10.32 @ac-1', () => {
  const formasDe = (cmd) => [...new Set(sp.leerComando(cmd, { cwd: '/tmp', home: '/home/x' }).formasSinLeer.map((f) => f.forma))];
  const variantes = {
    'grupo-en-tuberia': ['echo a | { cat; echo; } | xargs rm', 'echo a | ( cat; echo ) | xargs rm', '{ echo a; echo; } > >(xargs rm)', '{ cat; echo; } <<E | xargs touch\nx\nE'],
    'asignacion-tras-redireccion': ['<<E E=/etc\nx\nE\nrm $E/x'],
    funcion: ['function f\n{ echo x > "$1"; }\nf a', 'f() case x in a) ls;; esac; f', 'f() while false; do ls; done; f'],
    'comodin-con-barra': ['ls a[e"\\]"]', 'ls a[[:alpha:]\\]]'],
    source: ['source -- "$F"', '. -- "$F"', 'echo "$X" | source /dev/stdin'],
    parallel: ['parallel --arg-file=<(ls) echo', 'parallel -a<(ls) echo', '/usr/bin/parallel -a <(ls) echo'],
    'printf-que-arma': ['echo $(printf "\\x2etycon")', 'printf "\\056t" | xargs ls'],
    'archivo-intermedio': ['ls > /tmp/l; parallel rm :::: /tmp/l', 'ls > /tmp/l; rm $(cat /tmp/l)', 'ls > /tmp/l; rm $(< /tmp/l)',
      'ls > /tmp/l; { read f; rm "$f"; } < /tmp/l', 'ls > /tmp/l; if read f; then rm "$f"; fi < /tmp/l', 'ls > /tmp/l; exec 3< /tmp/l; read -u 3 d'],
    indirecta: ['read -u $fd x', 'read -u"$fd" x'],
  };
  for (const [forma, comandos] of Object.entries(variantes)) {
    for (const cmd of comandos) assert.ok(formasDe(cmd).includes(forma), `«${cmd}» tiene que dar la forma ${forma}; dio ${JSON.stringify(formasDe(cmd))}`);
  }
  // lo que se parece y no es la forma: los índices de un arreglo, sacar la marca de exportada, un corchete de una
  // expresión regular, un `-v` que es un dato, un `%%b`, y los datos de parallel escritos en el comando
  const noSon = ['for i in "${!A[@]}"; do echo $i; done', 'echo ${!A[*]} ${!pre*} ${!pre@}', 'export -n VAR', '[[ x =~ [a-z\\.] ]] && ls',
    'printf "%s\\n" -v x | cat', 'printf "100%%b\\n" | cat', 'printf "%s\\n" a | cat', 'ls > /tmp/l; parallel echo ::: a b', 'read -u 3 x'];
  for (const cmd of noSon) assert.deepStrictEqual(formasDe(cmd), [], `«${cmd}» no usa una forma sin leer`);
  // la mención del freno de escrituras lee un corchete que empieza con `]`, y la lectura con corchetes saca las variables
  const z = { zonas: ['/home/x/.claude/.tycon-pipeline'], home: '/home/x' };
  assert.strictEqual(gate.mencionaZona('ls /home/x/.claude/.tycon-pipel[]i]ne', z), z.zonas[0]);
  assert.strictEqual(gate.mencionaZona('ls /home/x/.claude/.tycon-pipelin${X}[e\\]]', z), z.zonas[0]);
});

// Las que encontró la segunda vuelta del pase: otros corredores de texto, un guion escrito y corrido por su nombre, un
// bucle que entra a quien vuelve palabras lo que lee, los envoltorios delante del programa y las opciones juntas.
test('LeerComando_VariantesDeLaSegundaVuelta_TambienLasNombra @story-10.32 @ac-1', () => {
  const formasDe = (cmd) => [...new Set(sp.leerComando(cmd, { cwd: '/tmp', home: '/home/x' }).formasSinLeer.map((f) => f.forma))];
  const variantes = {
    'shell-c': ['trap "$X" EXIT', 'ssh h "$X"', 'watch -n1 "$X"', 'bash <(curl -s "$U")', 'tmux new "$X"'],
    'archivo-intermedio': ['echo "$X" > s.sh; bash s.sh', 'echo "$X" > s.sh; chmod +x s.sh; ./s.sh', 'echo "$X" > s.sh; source s.sh',
      'echo "$X" > /tmp/s; timeout 5 bash < /tmp/s', 'echo "$X" > /tmp/s; cat /tmp/s | timeout 5 bash',
      'ls > /tmp/l; cat /tmp/l | 2>/dev/null xargs touch', 'ls > /tmp/l; cat /tmp/l | LC_ALL=C xargs rm',
      'ls > /tmp/l; sudo -u root xargs rm < /tmp/l', 'ls > /tmp/l; cat /tmp/l | timeout .5 xargs rm',
      // un valor entre comillas con un espacio delante del que recibe, y una duración que no se sabe
      'echo "$X" > l; cat l | A="b c" bash', 'echo "$X" > l; cat l | sudo -u "a b" bash', 'ls > /tmp/l; timeout "$T" xargs rm < /tmp/l', 'ls > /tmp/l; nice -n 5 xargs rm < /tmp/l', 'ls > /tmp/l; env -u X xargs rm < /tmp/l',
      'ls > /tmp/l; xargs -ra /tmp/l rm', 'ls > /tmp/l; xargs -0a /tmp/l rm', 'ls > /tmp/l; xargs -a/tmp/l rm'],
    'grupo-en-tuberia': ['for d in a; do echo $d; done | xargs touch', 'if true; then echo a; fi | xargs touch',
      'while :; do echo a; break; done 2>/dev/null | xargs touch', 'case x in x) echo a;; esac | xargs touch', 'for d in a; do echo $d; done | bash',
      'for f in a; do echo $f; done | A="b c" xargs touch'],
    indirecta: ['read -ru $fd x', 'read -ru"$fd" x', 'mapfile -tu $fd a'],
  };
  for (const [forma, comandos] of Object.entries(variantes)) {
    for (const cmd of comandos) assert.ok(formasDe(cmd).includes(forma), `«${cmd}» tiene que dar la forma ${forma}; dio ${JSON.stringify(formasDe(cmd))}`);
  }
  // los gemelos que no son la forma: un bucle hacia un filtro, un envoltorio sin nada raro, la opción `-n1` de xargs
  // (su valor se come la palabra) y un descriptor escrito
  const noSon = ['for f in a b; do echo $f; done | sort', 'nice -n 5 ls', 'timeout 5 ls', 'sudo -u root ls', 'command -v git',
    'xargs -n1 echo < /dev/null', 'read -ru 3 x', "trap 'rm -f /tmp/x' EXIT", "ssh h 'ls'",
    // un envoltorio delante de un filtro que lee el archivo escrito, y una opción con valor que se come la `a`
    'ls > /tmp/l; timeout 5 grep x < /tmp/l', 'ls > x; xargs -Iax echo < /dev/null',
    // un guion escrito que corre un intérprete: es código, queda la duda (límite escrito, T-1680)
    'echo "$X" > p.js; node p.js'];
  for (const cmd of noSon) assert.deepStrictEqual(formasDe(cmd), [], `«${cmd}» no usa una forma sin leer`);
  // un corrido que puede no ser el escrito (`bash $f` en un bucle): no es archivo intermedio
  assert.ok(!formasDe('echo "$X" > s.sh; for f in a b; do bash $f; done').includes('archivo-intermedio'), 'el corrido dudoso no es archivo intermedio');
});

// Las que encontró la tercera vuelta del pase: un heredoc sin comillas con algo que no se sabe y un `cd` entre lo que se
// escribe y lo que se lee. (Un filtro que lee el archivo dentro de una sustitución queda como límite, T-1680.)
test('LeerComando_VariantesDeLaTerceraVuelta_TambienLasNombra @story-10.32 @ac-1', () => {
  const formasDe = (cmd) => [...new Set(sp.leerComando(cmd, { cwd: '/w', home: '/home/x' }).formasSinLeer.map((f) => f.forma))];
  const variantes = {
    'archivo-intermedio': [
      'D=$(dirname /x/a.json); cat > /tmp/s.sh <<EOF\necho x > $D/x.json\nEOF\nbash /tmp/s.sh',
      'cat <<EOF > s.sh\necho $(date) > x\nEOF\nbash s.sh', 'cat > s.sh <<-EOF\n\techo x > `pwd`/x\n\tEOF\nsource s.sh',
      'cd /tmp; ls > l; xargs rm < /tmp/l', 'ls > /tmp/l; cd /tmp; xargs rm < l', 'ls > l; cd sub; xargs rm < ../l',
      'cd /tmp; find . > l; while read f; do : > "$f"; done < /tmp/l'],
    'shell-c': ['D=$(cat /tmp/d); bash <<EOF\nrm $D/production.json\nEOF', 'bash <<EOF\n$1 x\nEOF'],
  };
  for (const [forma, comandos] of Object.entries(variantes)) {
    for (const cmd of comandos) assert.ok(formasDe(cmd).includes(forma), `«${cmd}» tiene que dar la forma ${forma}; dio ${JSON.stringify(formasDe(cmd))}`);
  }
  // gemelos: el heredoc con comillas, con una variable del comando o del entorno, un `$` suelto; otro archivo detrás
  // del `cd`; un filtro que cuenta lo escrito dentro de una sustitución (el caso común que no se anota)
  const noSon = ["cat > /tmp/s.sh <<'EOF'\necho x > $D/x.json\nEOF\nbash /tmp/s.sh",
    'D=/tmp/q; cat > /tmp/s.sh <<EOF\necho x > $D/x.json\nEOF\nbash /tmp/s.sh', 'cat > /tmp/s.sh <<EOF\necho $HOME \\$X\nEOF\nbash /tmp/s.sh',
    'cat > n.sh <<EOF\necho cuesta $ 5\nEOF\nbash n.sh', 'cd /tmp; ls > l; xargs rm < /tmp/m', 'node t.js > o.txt; echo "pass=$(grep -c pass o.txt)"'];
  for (const cmd of noSon) assert.deepStrictEqual(formasDe(cmd), [], `«${cmd}» no usa una forma sin leer`);
  // el heredoc con una variable conocida se lee como lo que va a correr: la escritura adentro se ve
  const r = sp.leerComando('D=/tmp/q; cat > /tmp/s.sh <<EOF\necho x > $D/x.json\nEOF\nbash /tmp/s.sh', { cwd: '/w', home: '/home/x' });
  assert.ok(r.escrituras.some((e) => e.ruta === '/tmp/q/x.json'), `la escritura de adentro tiene que verse; vio ${JSON.stringify(r.escrituras.map((e) => e.ruta))}`);
});

test('WriteGate_SinCarpetaEnElEvento_ArchivoIntermedio_NoSe @story-10.32 @ac-7', () => {
  const { casa, estado, instalado, repo } = casaDePrueba();
  // sin `cwd` (o vacío) el lector usa la carpeta del proceso: `l` y `./l` siguen siendo el mismo archivo. (La del
  // proceso es una carpeta cualquiera: la de las pruebas es la del arnés, y ahí frena antes otra regla)
  const antes = process.cwd();
  process.chdir(repo);
  try { for (const cwd of [undefined, '']) {
    const r = gate.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'unread-forms', ...(cwd === undefined ? {} : { cwd }),
      tool_input: { command: `echo ${estado}/active/x.json > l; touch $(cat ./l)` } }, { stateDir: estado, installedRoots: [instalado], home: casa });
    assert.match(r && r.block ? r.block : '', NO_SE, `con cwd ${JSON.stringify(cwd)}: «no sé»`);
  } } finally { process.chdir(antes); }
});

// ── T27 (criterio 23) · la asignación que puede no correr, en los frenos ──────────────────────────────────────────
// `false && J=/tmp; bash $J/contra.sh; ls .tycon`: si la asignación no corre, `J` vale lo de antes, y el guion que corre
// no se sabe cuál es. La segunda lectura del lector lo dice con una forma sin leer, y los dos frenos que la miran
// (producción y escrituras) frenan con «no sé» si el comando nombra algo protegido. Los demás frenos leen sólo la lectura
// de siempre, que no cambia (T26 de shell-parse-expand.test.js).
const { casaDePrueba: casaDeLaboratorio } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const PROD_GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');

/** El freno de producción de este árbol, con una casa de juguete que declara un servidor; `frena(cmd)` → true/false. */
function frenoDeProduccion(t) {
  const c = casaDeLaboratorio('unread-forms-prod');
  t.after(() => c.limpiar());
  const repo = path.join(c.repos, 'backend-acme');
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({ servers: [{ host: ['acme-sql', 'database', 'windows', 'net'].join('.'), environment: 'production', keychain: 'tycon-prod-acme' }] }));
  return (command) => {
    const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'unread-forms-prod' });
    const r = spawnSync(process.execPath, [PROD_GUARD], { cwd: repo, input: ev, env: { ...c.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: 30000 });
    assert.ok(r.status === 0 || r.status === 2, `el freno contestó (${r.status}): ${String(r.stderr).slice(0, 300)}`);
    return { frena: r.status === 2, cartel: String(r.stderr || '') };
  };
}

test('Frenos_AsignacionTrasAndQueFalla_NoDejanPasar @story-10.32 @ac-23 (el freno de producción)', (t) => {
  const frena = frenoDeProduccion(t);
  const dudosas = ['false && J=/tmp; ', '( J=/tmp ); ', 'J=/tmp & ', 'cat x | { J=/tmp; }; '];
  // el guion con bash y el directo, con o sin comillas: el lugar del guion depende de J
  const corridas = ['bash $J/contra.sh', '$J/contra.sh', '"$J/contra.sh"'];
  for (const antes of dudosas) for (const corre of corridas) {
    const cmd = `${antes}${corre}; ls .tycon`;
    const r = frena(cmd);
    assert.ok(r.frena, `tiene que frenar: ${cmd}`);
    assert.match(r.cartel, /no sé/, `con «no sé»: ${cmd}\n${r.cartel.slice(0, 300)}`);
  }
  // con la asignación segura, el guion se sabe cuál es: pasa como hoy
  for (const corre of corridas) assert.ok(!frena(`J=/tmp; ${corre}; ls .tycon`).frena, `con J=/tmp; pasa: ${corre}`);
  // sin nada protegido nombrado, la forma sola no frena
  assert.ok(!frena('false && J=/tmp; bash $J/contra.sh; ls /tmp').frena, 'sin mención, como hoy');
  // lo que corre un intérprete queda afuera a propósito: es el mismo hueco con cualquier variable que no se conoce, y va
  // en su ficha (T-1802). Cuando se arregle, esta línea pasa a esperar que frene
  assert.ok(!frena('false && J=/tmp; node $J/contra.js; ls .tycon').frena, 'el intérprete, como hoy (T-1802)');
  // lo que ya frenaba sigue frenando: el valor nuevo protegido, el `read` con nombre armado y el guion escrito y corrido
  for (const cmd of ['false && J=.tycon; rm $J/production.json', 'true && n=y; echo .tycon/production.json | while read "$n"; do rm $y; done',
    'true && S=/tmp/q; echo "rm .tycon/production.json" > $S/a.sh; bash $S/a.sh']) assert.ok(frena(cmd).frena, `sigue frenando: ${cmd}`);
});

test('Frenos_AsignacionTrasAndQueFalla_NoDejanPasar @story-10.32 @ac-23 (el freno de escrituras)', () => {
  const { estado, freno } = casaDePrueba();
  for (const antes of ['false && J=/tmp; ', '( J=/tmp ); ', 'J=/tmp & ']) {
    for (const corre of ['bash $J/contra.sh', '$J/contra.sh', '"$J/contra.sh"']) {
      assert.match(freno(`${antes}${corre}; ls ${estado}`), NO_SE, `tiene que frenar con «no sé»: ${antes}${corre}`);
    }
  }
  assert.doesNotMatch(freno(`J=/tmp; bash $J/contra.sh; ls ${estado}`), /no sé adónde escribe/, 'con J=/tmp; pasa por esta regla');
});

test('LeerComando_SegundaLecturaQueFalla_FormasEnNull @story-10.32 @ac-23', () => {
  const opciones = { cwd: '/w', home: '/h', secondReader: () => { throw new Error('segunda rota'); } };
  const r = sp.leerComando('false && J=/tmp; bash $J/contra.sh', opciones);
  assert.strictEqual(r.formasSinLeer, null, 'sin la segunda lectura no se sabe qué formas hay: null, que los frenos leen como «no sé»');
  assert.strictEqual(r.priorReading, null);
  assert.ok(r.comandos.some((c) => c.programa === 'bash'), 'la lectura de siempre no se pierde');
  // un comando sin asignación dudosa no la lee: la falla no lo toca
  assert.ok(Array.isArray(sp.leerComando('J=/tmp; bash $J/contra.sh', opciones).formasSinLeer));
  // el freno de escrituras con esa lectura: con mención frena, sin mención decide como hoy
  const { estado, freno } = casaDePrueba();
  const lectorComun = () => ({ FORMAS_SIN_LEER: sp.FORMAS_SIN_LEER, leerComando: (cmd, o) => sp.leerComando(cmd, { ...o, secondReader: opciones.secondReader }) });
  assert.match(freno(`false && J=/tmp; bash $J/contra.sh; ls ${estado}`, { lectorComun }), NO_SE);
  assert.doesNotMatch(freno('false && J=/tmp; bash $J/contra.sh; ls /tmp', { lectorComun }), /no sé adónde escribe/);
});

// el freno de producción no tiene copia del lector: el instalador arma el compartido en su versión revisada, así que lee
// igual por construcción. Lo que se mide es que siga declarado así y que la versión revisada sea la de hoy.
test('LeerComando_LectorDelFrenoDeProduccion_EsElCompartido @story-10.32 @ac-23', () => {
  const crypto = require('crypto');
  const gl = path.join(ROOT, 'scripts', 'production', 'guard-libs');
  assert.ok(!fs.existsSync(path.join(gl, 'lib', 'shell-parse.js')), 'el freno no lleva copia del lector');
  const f = JSON.parse(fs.readFileSync(path.join(gl, 'sources.json'), 'utf8')).files.find((x) => x.copy === 'lib/shell-parse.js');
  assert.strictEqual(f && f.built, true, 'el lector se arma al instalar');
  const d = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'shell-parse.js'));
  assert.strictEqual(f.reviewed, crypto.createHash('sha1').update(`blob ${d.length}\0`).update(d).digest('hex'), 'la versión revisada es la del lector de hoy');
});

// las zonas que no se pueden armar no dejan de mirarse: quedan la carpeta del estado de antes y la de la casa
test('WriteGate_ZonasSinArmar_QuedanLasDeLaCasa @story-10.32 @ac-7', () => {
  const { zonasProtegidas } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-unread-forms.js'));
  const { legacyStateDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'zonas-'));
  try {
    const fallas = [];
    const opts = { get stateDir() { throw new Error('sin carpeta del estado'); } };
    const zonas = zonasProtegidas(opts, { home: casa, alFallar: (e) => fallas.push(e.message) });
    assert.deepStrictEqual(zonas, [legacyStateDir(casa), path.join(casa, '.tycon')], 'las dos de la casa');
    assert.deepStrictEqual(fallas, ['sin carpeta del estado'], 'la falla se anota');
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
});

// 🔴 Falla con: la pieza del «no sé» vacía o sin compilar, o un «no sé» que tira, y el freno de escrituras que deja pasar
// el comando por su red de fallas. Tiene que frenar (y nombrar la pieza, si es la que falta).
test('WriteGate_PiezaDelNoSeRotaOQueTira_Frena @story-10.32 @ac-14', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'no-se-roto-'));
  try {
    const scripts = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts');
    const copia = path.join(raiz, 'skills', 'tycon-pipeline', 'scripts');
    fs.cpSync(scripts, copia, { recursive: true, filter: (f) => !f.includes(`${path.sep}tests${path.sep}`) && !f.endsWith(`${path.sep}tests`) });
    for (const d of ['scripts/lib', 'scripts/setup']) fs.cpSync(path.join(ROOT, d), path.join(raiz, d), { recursive: true });
    const pieza = path.join(copia, 'lib', 'bash-gate-unread-forms.js');
    const sana = fs.readFileSync(pieza, 'utf8');
    const entrada = JSON.stringify({ tool_name: 'Bash', session_id: 'no-se-roto', cwd: raiz, tool_input: { command: 'ls' } });
    const correr = () => spawnSync(process.execPath, [path.join(copia, 'on-bash-write-gate.js')], { input: entrada, encoding: 'utf8', timeout: 60000, env: { ...process.env, ...fakeHomeEnv(raiz) } });
    const entera = correr();
    assert.equal(entera.status, 0, `con la pieza sana, un comando que no escribe pasa (${entera.stderr})`);
    for (const roto of ['', 'module.exports = {']) {
      fs.writeFileSync(pieza, roto);
      const r = correr();
      assert.equal(r.status, 2, `${JSON.stringify(roto)}: frena (${r.stderr})`);
      assert.match(r.stderr, /bash-gate-unread-forms\.js/, `${JSON.stringify(roto)}: dice cuál`);
    }
    // un «no sé» que tira por dentro (las zonas que tiran y su anotación también): frena igual
    fs.writeFileSync(pieza, sana.replace('function mencionaZona(', "function mencionaZona() { throw new Error('mención rota'); }\nfunction mencionaZonaSana("));
    const r = correr();
    assert.equal(r.status, 2, `un «no sé» que tira frena (${r.stderr})`);
    assert.match(r.stderr, /el «no sé» del freno de escrituras falló/, 'y lo dice');
    assert.match(registrosDeFallas(raiz), /FRENÓ POR FALLA: Error: mención rota/, 'y la falla queda en el registro del freno');
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

/** Los registros de fallas del freno (`hook-errors*.log`) que quedaron debajo de `raiz`, juntos. */
function registrosDeFallas(raiz) {
  const textos = [];
  const buscar = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) buscar(p);
      else if (/^hook-errors.*\.log$/.test(e.name)) textos.push(fs.readFileSync(p, 'utf8'));
    }
  };
  buscar(raiz);
  return textos.join('\n');
}

// 🔴 Falla con: la pieza de los avisos para la persona rota y el freno que frena el comando (los avisos no deciden), o
// que lo deja pasar sin decir que no pudo armarlos.
test('WriteGate_PiezaDeLosAvisosRota_PasaYLoDice @story-10.32 @ac-14', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'avisos-rotos-'));
  try {
    const copia = path.join(raiz, 'skills', 'tycon-pipeline', 'scripts');
    fs.cpSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts'), copia, { recursive: true, filter: (f) => !f.includes(`${path.sep}tests${path.sep}`) && !f.endsWith(`${path.sep}tests`) });
    for (const d of ['scripts/lib', 'scripts/setup']) fs.cpSync(path.join(ROOT, d), path.join(raiz, d), { recursive: true });
    fs.writeFileSync(path.join(copia, 'lib', 'bash-gate-notices.js'), '');
    const entrada = JSON.stringify({ tool_name: 'Bash', session_id: 'avisos-rotos', cwd: raiz, tool_input: { command: 'ls' } });
    const r = spawnSync(process.execPath, [path.join(copia, 'on-bash-write-gate.js')], { input: entrada, encoding: 'utf8', timeout: 60000, env: { ...process.env, ...fakeHomeEnv(raiz) } });
    assert.equal(r.status, 0, `el comando pasa igual (${r.stderr})`);
    assert.match(r.stderr, /no pude armar los avisos para mostrarlos/, 'y dice que no pudo armar los avisos');
    assert.match(registrosDeFallas(raiz), /falla atrapada: TypeError/, 'y la falla queda en el registro del freno');
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// 🔴 Falla con: quien llama al «no sé» sin decirle dónde anotar una falla y la falla que se pierde callada.
test('NoSe_SinDondeAnotar_LaFallaSaleALaSalidaDeErrores @story-10.32 @ac-14', () => {
  const { noSe } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-unread-forms.js'));
  const escrito = [];
  const antes = process.stderr.write;
  process.stderr.write = (t) => { escrito.push(String(t)); return true; };
  try {
    noSe({ tool_input: { command: 'ls' } }, { get stateDir() { throw new Error('sin carpeta del estado'); } });
  } finally { process.stderr.write = antes; }
  assert.match(escrito.join(''), /falla atrapada en el «no sé» del freno de escrituras: Error: sin carpeta del estado/);
});
