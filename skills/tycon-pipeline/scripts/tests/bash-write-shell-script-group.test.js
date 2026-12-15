'use strict';
// T-1158: el freno de escrituras lee el guion de shell que escribe una historia también cuando corre entre paréntesis
// (`(bash h.sh)`, `(cd sub && bash h.sh)`, `(env -C sub bash h.sh)`), y cuando el guion hace su propio `cd` y una carpeta de
// arriba del repo trae un espacio o una comilla (en Windows, cualquier usuario «Nombre Apellido»). Antes pasaban.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));

const SID = 'sesion-guion-en-grupo';
const HISTORIA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
// las carpetas de arriba del repo: lisa, con un espacio, con una comilla y con un paréntesis
const ARRIBA = ['liso', 'mi lab', "o'b", 'a(b'];

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

/** Un repo con una historia en curso debajo de la carpeta `arriba`, con los guiones que la escriben y los que no. */
function corral(arriba) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guion-grupo-')));
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, arriba, 'repo');
  for (const d of [path.join(estado, 'active'), path.join(repo, '.git'), path.join(repo, '.tycon'), path.join(repo, 'specs'), path.join(repo, 'sub'), path.join(repo, 'docs')]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  // stable-data: ningún guion corre; el freno sólo los lee
  const ejecutable = { mode: 0o755 };
  fs.writeFileSync(path.join(repo, 'h.sh'), '#!/bin/sh\necho x > specs/story-1.1.md\n', ejecutable);
  // un nombre que de verdad termina en `)`: el `)` del grupo se saca una sola vez
  fs.writeFileSync(path.join(repo, 'g)'), '#!/bin/sh\necho x > specs/story-1.1.md\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'arg.sh'), '#!/bin/sh\necho x > "$1"\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'bien.sh'), '#!/bin/sh\necho x > notas.txt\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'sub', 'h.sh'), '#!/bin/sh\necho x > ../specs/story-1.1.md\n', ejecutable);
  // con su propio `cd`: el renglón que escribe se lee desde la carpeta a la que entra
  fs.writeFileSync(path.join(repo, 'cd.sh'), '#!/bin/sh\ncd specs\necho hola\necho x > story-1.1.md\n', ejecutable);
  // sólo en `sub`: el freno no lo puede hallar desde la carpeta del comando
  fs.writeFileSync(path.join(repo, 'sub', 'solo.sh'), '#!/bin/sh\ncd ../specs\necho x > story-1.1.md\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'sub', 'solo-sed.sh'), "#!/bin/sh\ncd ../specs\nsed -i '' 's/in-progress/done/' story-1.1.md\n", ejecutable);
  fs.writeFileSync(path.join(repo, 'sub', 'solo-rm.sh'), '#!/bin/sh\ncd ../specs\nrm story-1.1.md\n', ejecutable);
  // en la raíz, corrido desde `specs`: escribe la historia de la carpeta donde corre
  fs.writeFileSync(path.join(repo, 'rel.sh'), '#!/bin/sh\necho x > story-1.1.md\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'sub', 'cd-bien.sh'), '#!/bin/sh\ncd ../docs\necho x > notas.md\n', ejecutable);
  return { raiz, estado, repo };
}

function juzgador({ estado, repo }) {
  return (c) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: SID, cwd: repo, tool_input: { command: c } }, { stateDir: estado, installedRoots: [] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}

// T1 GuionEnGrupo_EscribeLaHistoria_Frena
// 🔴 Falla con: el `)` que cierra el grupo pegado al nombre del guion (`h.sh)`), al de un guion corrido como programa
// (`./h.sh)`) o a su último argumento, suelto detrás de la entrada (`(sh < h.sh)`), de más de un grupo (`((bash h.sh))`)
// o con el grupo al fondo (`(bash h.sh)&`): el guion no se encuentra en el disco, o su `$1` no es la historia, y pasa.
test('T1 GuionEnGrupo_EscribeLaHistoria_Frena — el guion que corre entre paréntesis se lee', () => {
  for (const arriba of ARRIBA) {
    const c = corral(arriba);
    try {
      const freno = juzgador(c);
      for (const cmd of ['(bash h.sh)', '( bash h.sh )', '(sh ./h.sh)', '(./h.sh)', '(source h.sh)', '(cd sub && bash h.sh)', '(env -C sub bash h.sh)',
        '(bash arg.sh specs/story-1.1.md)', 'true && (bash h.sh) || true', '{ bash h.sh; }', '(sh < h.sh)', '( bash < h.sh )', "bash 'g)'", "(bash 'g)')",
        '( (bash h.sh) )', '(true; (bash h.sh))', '((bash h.sh))', '(echo a && (./h.sh))', '(bash h.sh)&', '(bash h.sh) &',
        "(true); (bash 'g)')", "(cd specs && ls); (bash 'g)')", 'if (bash h.sh); then echo; fi']) {
        assert.strictEqual(freno(cmd), HISTORIA, `${arriba}: ${cmd}`);
      }
    } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
  }
});

// T2 GuionEscritoEnGrupo_EscribeLaHistoria_Frena
// 🔴 Falla con: el guion que el mismo comando escribe con un heredoc y corre entre paréntesis (`(sh x.sh)`) sin leer.
test('T2 GuionEscritoEnGrupo_EscribeLaHistoria_Frena — el guion del heredoc corrido entre paréntesis', () => {
  const c = corral('liso');
  try {
    const freno = juzgador(c);
    assert.strictEqual(freno("cat > x.sh <<'EOF'\necho x > specs/story-1.1.md\nEOF\n(sh x.sh)"), HISTORIA);
    assert.strictEqual(freno("cat > x.sh <<'EOF'\necho x > specs/story-1.1.md\nEOF\n( (sh x.sh) )"), HISTORIA);
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T3 GuionConCdPropio_CarpetaDeArribaRara_Frena
// 🔴 Falla con: el `cd` que el freno pone delante del renglón del guion, o delante del guion hallado en otra carpeta,
// escrito con la carpeta entera entre comillas: con un espacio o una comilla en una carpeta de arriba, el lector de
// carpetas no lo sigue, el renglón se lee desde la del comando y la historia no se ve.
test('T3 GuionConCdPropio_CarpetaDeArribaRara_Frena — el cd del guion con un espacio o una comilla arriba del repo', () => {
  for (const arriba of ARRIBA) {
    const c = corral(arriba);
    try {
      const freno = juzgador(c);
      for (const cmd of ['bash cd.sh', '(bash cd.sh)', 'env -C sub bash solo.sh', 'env -C sub bash solo-sed.sh', 'env -C sub bash solo-rm.sh',
        '(cd sub && bash solo.sh)', 'env -C specs bash ../rel.sh', '(cd specs && bash ../rel.sh)']) {
        assert.strictEqual(freno(cmd), HISTORIA, `${arriba}: ${cmd}`);
      }
    } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
  }
});

// T4 GuionQueNoTocaHistorias_Pasa
// 🔴 Falla con: frenar el guion que no escribe ninguna historia, entre paréntesis o con un `cd` propio a otra carpeta,
// aunque una carpeta de arriba traiga un espacio, una comilla o un paréntesis; o tomar por cierre de un grupo el `)` de
// un patrón de `case`, de una lista o de una sustitución, aunque otro grupo del comando abra y cierre antes, y leer como
// guion corrido el que sólo se nombra.
test('T4 GuionQueNoTocaHistorias_Pasa — lo que no escribe una historia sigue pasando', () => {
  for (const arriba of ARRIBA) {
    const c = corral(arriba);
    try {
      const freno = juzgador(c);
      for (const cmd of ['(bash bien.sh)', '(cd sub && bash cd-bien.sh)', 'env -C sub bash cd-bien.sh', '(bash arg.sh notas.txt)',
        'case "$f" in\n  ./h.sh)\n    echo es ;;\nesac', 'case "$f" in\n  sub/h.sh|./h.sh)\n    echo es ;;\nesac', 'a=(x ./h.sh)',
        'SCRIPTS=(./bien.sh ./h.sh)', 'x=$(cat ./h.sh)', 'X=1 Y=$(dirname ./h.sh)',
        '(true); a=(x ./h.sh)', '(true); x=$(cat ./h.sh)', '(cd sub && ls)\nSCRIPTS=(./bien.sh ./h.sh)',
        '(true); case "$f" in\n  ./h.sh)\n    echo es ;;\nesac', 'case "$f" in\n  (./h.sh)\n    echo es ;;\nesac',
        'f () { echo a; }; a=(x ./h.sh)', 'echo "listo (ok)"; x=$(cat ./h.sh)', "echo '('; x=$(cat ./h.sh)",
        'echo $(( (1+2) )); a=(x ./h.sh)', '[[ $f =~ ^(a|b)$ ]] && a=(x ./h.sh)']) {
        assert.strictEqual(freno(cmd), '', `${arriba}: ${cmd}`);
      }
    } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
  }
});

// T5 CdDesde_SeSigueDesdeLaCarpetaDelComando
// 🔴 Falla con: un `cd` que el lector de carpetas no sigue: con la ruta entera entre comillas que llevan una comilla
// adentro, con `\` en Windows, o con una carpeta relativa que empieza con `-` sin `./` (se leería como opción).
test('T5 CdDesde_SeSigueDesdeLaCarpetaDelComando — relativo si se puede, y con / en Windows', () => {
  const { cdDesde } = require(path.join(SCRIPTS, 'lib', 'bash-gate-shell-test.js'));
  assert.strictEqual(cdDesde('/x/mi lab/repo/specs', '/x/mi lab/repo', 'linux'), 'cd specs');
  assert.strictEqual(cdDesde("/x/o'b/repo/specs", "/x/o'b/repo/sub", 'darwin'), 'cd ../specs');
  assert.strictEqual(cdDesde('/x/repo/mis specs', '/x/repo', 'linux'), "cd 'mis specs'");
  assert.strictEqual(cdDesde('/x/repo', '/x/repo', 'linux'), 'cd .');
  assert.strictEqual(cdDesde('/x/repo/-raro', '/x/repo', 'linux'), 'cd ./-raro');
  assert.strictEqual(cdDesde("/x/o'b/repo/-raro", "/x/o'b/repo", 'linux'), 'cd ./-raro');
  assert.strictEqual(cdDesde('C:\\Users\\Ana Paz\\repo\\specs', 'C:\\Users\\Ana Paz\\repo', 'win32'), 'cd specs');
  assert.strictEqual(cdDesde('D:\\repo\\specs', 'C:\\Users\\Ana Paz\\repo', 'win32'), 'cd D:/repo/specs');
});

// T6 CierresDeGrupo_ConMuchosTramos_CrecenConElLargo
// 🔴 Falla con: contar los cierres de cada tramo recorriendo el comando entero, o buscando el tramo desde el principio:
// con muchos tramos el freno tarda con el cuadrado del largo (18 s en la CI con `cp a b <<<x;` repetido, contra un
// tope de 5). Con 8 veces más tramos tiene que tardar del orden de 8 veces más, no 64.
test('T6 CierresDeGrupo_ConMuchosTramos_CrecenConElLargo @fix-T-1158 — el lector de cierres no crece con el cuadrado del largo', () => {
  const { sinElCierre } = require(path.join(SCRIPTS, 'lib', 'bash-gate-shell-test.js'));
  const medir = (n, forma) => {
    const tramos = Array.from({ length: n }, (_, i) => forma(i));
    const cmd = tramos.join('; ');
    let mejor = Infinity;
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const t0 = process.hrtime.bigint();
      for (const t of tramos) sinElCierre(t, t.split(' '), cmd);
      mejor = Math.min(mejor, Number(process.hrtime.bigint() - t0) / 1e6);
    }
    return mejor;
  };
  for (const [nombre, forma] of [['grupos distintos', (i) => `(echo ${i})`], ['grupos iguales', () => '(true)'], ['sin cierre', () => 'cp a b <<<x']]) {
    const corto = medir(1500, forma);
    const largo = medir(12000, forma);
    assert.ok(largo < 5000, `${nombre}: tardó ${Math.round(largo)} ms con 12000 tramos`);
    // con poco tiempo el cociente es ruido: sólo cuenta si el largo pasa de 50 ms
    if (largo > 50) assert.ok(largo / Math.max(corto, 1) < 24, `${nombre}: ${Math.round(corto)} ms → ${Math.round(largo)} ms, crece ${(largo / corto).toFixed(1)} veces con 8 veces el largo`);
  }
  // y sigue sacando el cierre de cada grupo, también repetido
  const cmd = '(bash g.sh); (bash g.sh)';
  assert.deepStrictEqual(sinElCierre('(bash g.sh)', ['(bash', 'g.sh)'], cmd), ['(bash', 'g.sh']);
  assert.deepStrictEqual(sinElCierre('(bash g.sh)', ['(bash', 'g.sh)'], cmd), ['(bash', 'g.sh']);
});
