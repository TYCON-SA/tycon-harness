#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * bash-write-variables.test.js — variables del comando en la puerta de la consola (T5-T9).
 *
 * QUÉ CUIDA: que la puerta de la consola (`on-bash-write-gate.js`) lea las variables del propio comando antes de decidir
 * dónde escribe. Caso real de un producto del equipo: `SP=<scratchpad>; python3 -c "open('$SP/x.cs','w')"` sale
 * frenado como «EDICIÓN INVISIBLE»: el freno arma `<repo>/$SP/x.cs` sin expandir y lo cuenta como código del repo de la
 * corrida. Y el escape del dev (`TYCON_LEDGER_VISIBLE=off`) promete una constancia en gates.log, y esa constancia tiene que escribirse.
 *
 * Las variables las expande `lib/command-vars.js` (un lector propio de la skill:
 * el compartido `scripts/lib/shell-parse.js` da rutas falsas para esto — ver su cabecera).
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-variables.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
// un guion más grande que lo que el freno lee entero: sale del tope, así sigue siéndolo si el tope cambia
const MAS_QUE_EL_TOPE = require(path.join(__dirname, '..', 'lib', 'bash-gate-words.js')).GUION_TOPE + 44 * 1024;
// la ruta de una constancia, armada por partes: este guion también lo lee el freno cuando alguien corre la prueba, y
// escrita entera dentro de los comandos de ejemplo la tomaría como una constancia que el guion escribe
const RUTA_CONSTANCIA = ['.github', 'control-changes', 'n.md'].join('/');
const RUTA_CONSTANCIA_JSON = ['.github', 'control-changes', 'abc.json'].join('/');

const SCRIPTS = path.join(__dirname, '..');
const { tiempoDeProcesador, vecesMas } = require('../../../../scripts/tests/lib/time-budget.js');
const { crecimientoEstable } = require('../../../../scripts/tests/lib/growth-ratio.js');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { sh, shellPath } = require('../../../../scripts/tests/lib/shell-path.js');

const SID = 'sesion-725';

function corral() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vars-725-')));
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, 'repo');
  const scratch = path.join(raiz, 'scratchpad');
  for (const d of [estado, path.join(repo, 'src'), scratch]) fs.mkdirSync(d, { recursive: true });
  // corrida abierta con el plan aprobado: el carril deja editar, el registro visible exige Edit/Write
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'active', `${SID}.json`), JSON.stringify({
    storyId: '9.9', repoPath: repo, sessionId: SID, stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8],
  }));
  return { raiz, estado, repo, scratch };
}

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const readTargets = (text) => bash.destinosResueltos(text, '/repo', 'linux');
/**
 * El texto con un número distinto cada vez: el lector recuerda los últimos comandos, y uno repetido saldría de esa
 * memoria. Va en una orden vacía (`: 7`) y no en un comentario: con un comentario el lector no sigue las variables, y se
 * mediría una lectura que no hizo.
 */
let measureCount = 0;
const numbered = (text) => `${text}\n: ${++measureCount}`;
/** Lo que tarda `read` con el texto de largo `size` que da `build`, en ms. */
function measureOnce(build, size, read) {
  const text = numbered(build(size));
  const t0 = process.hrtime.bigint();
  assert.doesNotThrow(() => read(text));
  return Number(process.hrtime.bigint() - t0) / 1e6;
}
/**
 * `read` no crece de más: el texto de largo `size` contra uno ocho veces más largo. Lineal da unas 8 veces y cuadrático, 64.
 * Se mira cuántas veces más tarda, y no un tope fijo en ms, que en una máquina cargada falla sin que nada crezca de más.
 */
function assertGrowsLinearly(label, build, size, read) {
  const plain = read(build(size));
  const again = read(numbered(build(size)));
  assert.deepEqual(Array.isArray(again) ? again.slice(0, plain.length) : again, plain, `${label}: el número agregado no cambia lo que se lee`);
  const r = crecimientoEstable({ medir: (n) => measureOnce(build, n, read), chico: size, grande: size * 8, tope: 24 });
  assert.ok(r.veces <= 24, `${label}: ocho veces más largo tardó ${r.veces.toFixed(1)} veces más (${r.chico.toFixed(1)} y ${r.grande.toFixed(1)} ms, ${r.vueltas} vueltas): no crece lineal`);
  assert.ok(r.grande < 15000, `${label}: tardó ${r.grande.toFixed(0)} ms`);
}

const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1', NADIE: undefined };
const ev = (command, cwd) => ({ tool_name: 'Bash', session_id: SID, cwd, tool_input: { command } });

test('T5 BashWrite_VariableDefinidaEnElComando_Resuelve — VAR=, ${VAR} y export', () => {
  const { repo } = corral();
  conEnv(ENV, () => {
    const casos = [
      [`SP=/tmp/x; python3 -c "open('$SP/a.cs','w').write('1')"`, '/tmp/x/a.cs'],
      [`SP=/tmp/x && cat > "\${SP}/b.cs" <<'EOF'\nint b;\nEOF`, '/tmp/x/b.cs'],
      [`export SP=/tmp/y; cp src/a.cs $SP/c.cs`, '/tmp/y/c.cs'],
    ];
    for (const [cmd, esperado] of casos) {
      // mide cómo se expande la variable: la ruta, leída como la lee el shell (`/tmp/x`), en cualquier sistema
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.deepEqual(r.map((d) => d.abs), [esperado], `comando: ${cmd}`);
      assert.deepEqual(r[0].sinResolver, [], `nada sin resolver en: ${cmd}`);
    }
  });
});

test('T6 BashWrite_ScratchpadConPipelineAbierto_NoFrena', () => {
  const { estado, repo, scratch } = corral();
  conEnv(ENV, () => {
    const r = bash.handle(ev(sh`SP=${scratch}; python3 -c "open('$SP/servicetests-head.cs','w').write('x')"`, repo), { stateDir: estado });
    assert.equal(r, null, `el scratchpad no es código del repo de la corrida: ${r && r.block}`);
  });
});

test('T7 BashWrite_VariableAlRepoConPipelineAbierto_Frena — expandir no abre un hueco', () => {
  const { estado, repo } = corral();
  conEnv(ENV, () => {
    const r = bash.handle(ev(sh`R=${repo}; cat > $R/src/x.cs <<'EOF'\nint x;\nEOF`, repo), { stateDir: estado });
    assert.ok(r && r.block, 'una escritura al repo por variable sigue siendo invisible para el registro');
    assert.match(r.block, /EDICIÓN INVISIBLE/);
    // la ruta, con la barra que muestre el sistema
    const enRuta = repo.split(/[\\/]/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]');
    assert.match(r.block, new RegExp(`${enRuta}[\\\\/]src[\\\\/]x\\.cs`));
  });
});

test('T8 BashWrite_VariableSinDefinir_FrenaYLoDice', () => {
  const { estado, repo } = corral();
  conEnv(ENV, () => {
    const r = bash.handle(ev(`cat > $NADIE/src/x.cs <<'EOF'\nint x;\nEOF`, repo), { stateDir: estado });
    assert.ok(r && r.block, 'sin saber adónde va, se frena del lado seguro');
    assert.match(r.block, /\$NADIE/, 'nombra la variable');
    assert.match(r.block, /sin resolver/i, 'y dice que no se pudo resolver');
    // Si la variable es el nombre entero o la extensión, tampoco se sabe si es código
    for (const cmd of ['cat > $NADIE <<EOF\nx\nEOF', 'cat > src/x.$NADIE <<EOF\nx\nEOF']) {
      const b = bash.handle(ev(cmd, repo), { stateDir: estado });
      assert.ok(b && b.block, `frena: ${cmd}`);
    }
  });
});

test('T9 BashWrite_EscapeDelDev_DejaConstancia — el escape pasa y queda en gates.log', () => {
  const { estado, repo } = corral();
  conEnv({ ...ENV, TYCON_LEDGER_VISIBLE: 'off' }, () => {
    const r = bash.handle(ev(`cat > src/y.cs <<'EOF'\nint y;\nEOF`, repo), { stateDir: estado });
    assert.equal(r, null, 'el escape del dev deja pasar');
  });
  const log = path.join(estado, 'gates.log');
  assert.ok(fs.existsSync(log), 'gates.log tiene que existir');
  const lineas = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const esc = lineas.find((l) => l.name === 'ledger-visible' && l.status === 'escaped');
  assert.ok(esc, `falta la línea escaped: ${JSON.stringify(lineas)}`);
  assert.ok((esc.paths || []).some((p) => /[\\/]src[\\/]y\.cs$/.test(p)), 'con el archivo que pasó');
});

// T19 — casos límite. Expandir con el lector compartido (`shell-parse.js`) no sirve: está hecho para otro freno,
// guarda sólo la ÚLTIMA asignación, no mira el ambiente y toma `$(mktemp -d)` como texto. El lector propio tiene
// que resolver como el shell o, si no puede, decir que no pudo (nunca una ruta inventada).
test('T19 BashWrite_CasosDelPaseAdversarial_ResuelveComoElShellONoResuelve', () => {
  // los comandos se leen como en Linux: la casa también es de Linux, no la de la máquina (en Windows, `D:\…`)
  const home = '/home/dev';
  conEnv({ ...ENV, SP: '/tmp/out', REPO: undefined, TMPDIR: '/tmp/zz', HOME: home, USERPROFILE: home }, () => {
    const uno = (cmd) => { const r = bash.destinosResueltos(cmd, '/repo', 'linux'); assert.equal(r.length, 1, cmd); return r[0]; };
    // un `$(mktemp -d)` solo se sabe dónde queda (en $TMPDIR), aunque no su nombre: lib/command-vars.js `carpetaDeMktemp`
    assert.deepEqual(uno('SP=$(mktemp -d); echo hi > "$SP/x.cs"'), { raw: '$SP/x.cs', abs: '/tmp/zz/tmp.XXXXXXXXXX/x.cs', sinResolver: [], temporal: true });
    // otra sustitución de comando: no se sabe el valor → sin resolver, adentro del repo (lado seguro) y avisado
    for (const cmd of ['SP=`mktemp -d`; echo hi > $SP/x.cs', 'SP="$(mktemp -d)"/sub; echo hi > $SP/x.cs']) {
      const d = uno(cmd);
      assert.deepEqual(d.sinResolver, ['SP'], `sin resolver en: ${cmd} → ${JSON.stringify(d)}`);
      assert.ok(d.abs.startsWith('/repo/'), `del lado seguro: ${d.abs}`);
    }
    // una asignación que no se resuelve NO cae al valor viejo del ambiente (SP=/tmp/out)
    assert.deepEqual(uno('SP=$REPO/src; cat > $SP/a.cs').sinResolver, ['SP']);
    // armada desde el ambiente: $HOME y $TMPDIR se resuelven
    assert.equal(uno('D=$HOME/x; echo hi > $D/a.cs').abs, `${home}/x/a.cs`);
    assert.equal(uno('T=$TMPDIR/w; echo hi > $T/a.cs').abs, '/tmp/zz/w/a.cs');
    // ${VAR:-x}, ${VAR%…}: no se interpreta → sin resolver, nunca una ruta corrupta
    for (const cmd of ['SP=/tmp/x; echo hi > "${SP:-/z}/a.cs"', 'R=/repo; echo hi > ${R%/}/src/a.cs']) {
      const d = uno(cmd);
      assert.equal(d.sinResolver.length, 1, `${cmd} → ${JSON.stringify(d)}`);
      assert.ok(d.abs.startsWith('/repo/'), `del lado seguro: ${d.abs}`);
    }
    // reasignación: cada destino con el valor que la variable tenía EN ESE PUNTO del comando
    const dos = bash.destinosResueltos('SP=/tmp/a; echo 1 > $SP/1.cs; SP=/repo/src; echo 2 > $SP/2.cs', '/repo', 'linux');
    assert.deepEqual(dos.map((d) => d.abs), ['/tmp/a/1.cs', '/repo/src/2.cs']);
    // el MISMO destino escrito dos veces con la variable reasignada en el medio: no se sabe cuál
    // de los dos valores mirar → sin resolver, del lado seguro (tomar el primero dejaría pasar el que cae en el repo)
    const rep = bash.destinosResueltos('SP=/tmp/a; echo 1 > $SP/x.cs; SP=/repo; echo 2 > $SP/x.cs', '/repo', 'linux');
    assert.equal(rep.length, 1, 'un destino (el texto es el mismo)');
    assert.deepEqual(rep[0].sinResolver, ['SP'], JSON.stringify(rep));
    assert.ok(rep[0].abs.startsWith('/repo/'), rep[0].abs);
  });
});

// T24 — sólo cuenta una asignación que el shell de verdad deja puesta.
// Lo que está entre comillas o en el cuerpo de un heredoc es texto; un `VAR=x cmd` vale sólo para ese comando; en un
// subshell, después de `||` o dentro de un `then`/`else`/`do` puede no haber pasado. Esos casos son «no sé», nunca un valor.
test('T24 BashWrite_SoloCuentanLasAsignacionesQueQuedanPuestas', () => {
  conEnv({ ...ENV, SP: '/repo' }, () => {
    const uno = (cmd) => { const r = bash.destinosResueltos(cmd, '/repo', 'linux'); assert.equal(r.length, 1, cmd); return r[0]; };
    // entre comillas y en un heredoc: texto, no asignación → vale el ambiente (SP=/repo)
    assert.equal(uno('echo "SP=/tmp/x"; cat > $SP/a.cs').abs, '/repo/a.cs');
    const conHeredoc = bash.destinosResueltos("cat > /tmp/nota.txt <<'EOF'\nSP=/tmp/x\nEOF\ncp a.cs $SP/a.cs", '/repo', 'linux');
    assert.equal(conHeredoc.find((d) => d.raw === '$SP/a.cs').abs, '/repo/a.cs');
    // prefijo, subshell, después de ||, dentro de then: no se sabe si quedó puesta → sin resolver
    for (const cmd of ['SP=/tmp/x make; cat > $SP/a.cs', '(SP=/tmp/x); cat > $SP/a.cs', 'false || SP=/tmp/x; cat > $SP/a.cs',
      'if true; then SP=/tmp/x; fi; cat > $SP/a.cs']) {
      assert.deepEqual(uno(cmd).sinResolver, ['SP'], cmd);
    }
    // el texto del destino aparece antes como lectura y después como escritura, con la variable reasignada
    assert.deepEqual(uno('SP=/tmp/x; echo $SP/a.cs; SP=/repo; cat > $SP/a.cs').sinResolver, ['SP']);
  });
  // y no se vuelve lento con un heredoc enorme
  assertGrowsLinearly('un heredoc enorme', (k) => `SP=/tmp/x; cat > $SP/a.cs <<'EOF'\n${'una con  espacios\n'.repeat(k)}EOF`, 2500, readTargets);
});

// T26 — el lector es CONSERVADOR. Una asignación cuenta sólo si seguro quedó puesta
// en el shell de la sesión; ante cualquier forma que no sabe leer del todo, «no sé» (frena avisando). Y nunca tira: un
// error adentro del freno es un freno apagado (el hook falla abierto).
test('T26 BashWrite_LectorConservador_NoSeAnteLoQueNoLeeDelTodo', () => {
  conEnv({ ...ENV, SP: '/repo' }, () => {
    const uno = (cmd) => { const r = bash.destinosResueltos(cmd, '/repo', 'linux'); return r.find((d) => /\$/.test(d.raw)); };
    for (const cmd of [
      'true && SP=/tmp/x; cat > $SP/a.cs',          // condicional
      'echo hola | SP=/tmp/x; cat > $SP/a.cs',      // del lado de un caño: subshell
      'SP=/tmp/x & cat > $SP/a.cs',                 // en segundo plano: subshell
      'f() { SP=/tmp/x; }; cat > $SP/a.cs',         // cuerpo de función: no corre al definirla
      'echo \\"; SP=/tmp/x; cat > $SP/a.cs',        // comilla escapada
      "# it's\nSP=/tmp/x; cat > $SP/a.cs",          // comentario con apóstrofe
    ]) {
      assert.deepEqual(uno(cmd).sinResolver, ['SP'], cmd);
    }
    // lo de siempre sigue andando
    assert.equal(uno('SP=/tmp/x; cat > $SP/a.cs').abs, '/tmp/x/a.cs');
    assert.equal(uno('SP=/tmp/x\ncat > $SP/a.cs').abs, '/tmp/x/a.cs');
  });
  // entradas hostiles: ni se cuelga ni tira. Las 10000 aperturas de heredoc tardaban 47 veces lo de 1250 cuando su cuerpo
  // se buscaba en todo el resto por cada una, y las de un mismo renglón cuando cada una miraba el renglón desde el principio
  const cadena = (n) => Array.from({ length: n }, (_, i) => (i ? `A${i}=$A${i - 1}` : 'A0=/tmp')).join('; ') + `; cat > $A${n - 1}/x.cs`;
  const aperturas = (n) => 'cat <<X1\n'.repeat(n) + 'SP=/tmp/x; cat > $SP/a.cs';
  const enUnRenglon = (n) => `cat ${'<<A '.repeat(n)}\nSP=/tmp/x; cat > $SP/a.cs`;
  // (T-1117) detrás de una cuenta, y con sus cierres: cada apertura buscaba su cierre recorriendo la lista desde el
  // principio, y la lectura de la cuenta copiaba la expresión vieja del cuerpo de heredoc
  const trasUnaCuenta = (n) => `echo $((1)) ${'<<A '.repeat(n)}\nSP=/tmp/x; cat > $SP/a.cs`;
  const conSusCierres = (n) => `cat ${'<<A '.repeat(n)}\n${'A\n'.repeat(n)}\nSP=/tmp/x; cat > $SP/a.cs`;
  for (const [nombre, entrada] of [['la cadena de asignaciones', cadena], ['las aperturas de heredoc', aperturas],
    ['las aperturas en un renglón', enUnRenglon], ['las aperturas detrás de una cuenta', trasUnaCuenta],
    ['las aperturas con sus cierres', conSusCierres]]) assertGrowsLinearly(nombre, entrada, 1250, readTargets);
  // y qué posiciones son texto de comando, medido solo: adentro del lector entero, lo demás tapaba cuánto crecía. Con
  // 20000 aperturas, buscar el cuerpo de cada una en todo el resto tardaba unas 60 veces lo de 2500
  const { posicionesDeComando } = require('../lib/bash-gate-words.js');
  // (las de un renglón se leen tan rápido que con ese largo la medida no se distingue del reloj: van con 10000)
  for (const [nombre, entrada, largo] of [['las aperturas de heredoc', aperturas, 2500], ['las aperturas en un renglón', enUnRenglon, 10000]]) {
    assertGrowsLinearly(`posicionesDeComando, ${nombre}`, entrada, largo, posicionesDeComando);
  }
  // y los heredocs del lector compartido, medidos solos: con 20000 aperturas y sus cierres, buscar el cierre de cada una
  // desde el principio de la lista tardaba unas 60 veces lo de 2500. Este caso todavía no es lineal (da unas 30 veces): por
  // eso no usa assertGrowsLinearly y se queda con su tope, la menor de nueve medidas de cada largo, intercaladas
  const { heredocs } = require('../../../../scripts/lib/shell-parse.js');
  let [chico, ms] = [Infinity, Infinity];
  for (let i = 0; i < 9; i++) {
    chico = Math.min(chico, measureOnce(conSusCierres, 2500, heredocs));
    ms = Math.min(ms, measureOnce(conSusCierres, 20000, heredocs));
  }
  assert.ok(ms < chico * 24 + 100, `shell-parse heredocs: la entrada entera tardó ${ms.toFixed(0)} ms y la de un octavo ${chico.toFixed(0)} ms: no crece lineal`);
});

// T40 (T-1117) — leer los heredocs en tiempo lineal no cambia qué cierre toma cada apertura: con varios del mismo
// delimitador, dos en un renglón, uno sin cierre, `<<-` con tabs y un renglón con el nombre y un blanco detrás (que no
// cierra). Lo mismo para lo que queda del comando sin sus cuerpos, con un shell antes o después en el mismo renglón.
test('T40 BashWrite_HeredocsLineales_CadaAperturaTomaSuCierre', () => {
  const { heredocs, sinHeredocs } = require('../../../../scripts/lib/shell-parse.js');
  const cuerpos = (t) => heredocs(t).map((h) => [h.delim, h.cuerpo]);
  assert.deepStrictEqual(cuerpos('cat > a <<EOF\nx\nEOF\ncat > b <<EOF\ny\nEOF'), [['EOF', 'x'], ['EOF', 'y']]);
  assert.deepStrictEqual(cuerpos('cat <<A >a; cat <<B >b\n1\nA\n2\nB'), [['A', '1'], ['B', '2']]);
  assert.deepStrictEqual(cuerpos('cat <<E >a; cat <<E >b\n1\nE\n2\nE'), [['E', '1'], ['E', '2']]);
  assert.deepStrictEqual(cuerpos('cat <<X\nq\ncat <<Y\nr\nY'), [['Y', 'r']]);
  assert.deepStrictEqual(cuerpos('cat <<-E\n\tx\n\tE\ncat <<E\ny\nE'), [['E', '\tx'], ['E', 'y']]);
  assert.deepStrictEqual(cuerpos('cat <<E\nE \nz\nE'), [['E', 'E \nz']]);
  const dos = 'bash <<A; cat <<B >x\necho uno > /r/a\nA\nrm -rf /\nB\necho fin';
  assert.strictEqual(sinHeredocs(dos), 'bash  __HEREDOC__; cat <<B >x\necho fin');
  assert.strictEqual(sinHeredocs(dos, { salvoShell: true }), 'bash <<A; cat <<B >x\necho uno > /r/a\nA\necho fin');
  const despues = 'cat <<A >x; bash <<B\nrm y\nA\necho dos > /r/b\nB';
  assert.strictEqual(sinHeredocs(despues), 'cat  __HEREDOC__ >x; bash <<B');
  assert.strictEqual(sinHeredocs(despues, { salvoShell: true }), 'cat  __HEREDOC__ >x; bash <<B\necho dos > /r/b\nB');
  const renglones = 'cat <<A\nq\nA\nbash <<B\necho tres > /r/c\nB';
  assert.strictEqual(sinHeredocs(renglones), 'cat  __HEREDOC__\nbash  __HEREDOC__');
  assert.strictEqual(sinHeredocs(renglones, { salvoShell: true }), 'cat  __HEREDOC__\nbash <<B\necho tres > /r/c\nB');
});

// T39 (T-1195) — una cuenta `$((…))` no deja «sin resolver» una variable con ruta literal del mismo comando:
// `SP=<ruta>; cat > $SP/archivo <<EOF` con un `$((++n))` cerca escribe en `<ruta>`. Una cuenta cerrada no esconde el
// heredoc que viene detrás en su renglón, y una cuenta que asigna (`++n`) deja en «no sé» sólo lo que asigna. Lo que
// depende de lo que vale una variable que no se sabe (del ambiente, de un texto) sigue en «no sé»: la cuenta lo evalúa
// y puede asignar otra.
test('T39 BashWrite_CuentaCerca_NoDejaSinResolverLaRutaLiteral', () => {
  conEnv({ ...ENV, SP: '/repo' }, () => {
    const uno = (cmd) => bash.destinosResueltos(cmd, '/repo', 'linux').find((d) => /\$/.test(d.raw));
    // un `))` entre comillas adentro de la cuenta no la cierra. Si la cerrara, `<< 1` se leería como un heredoc y su
    // «cuerpo» escondería la asignación que corre de verdad. Hoy el lector entero llega antes a «no sé»: la prueba cuida
    // que siga así si eso cambia
    const escondida = uno('D=/tmp/x; echo $(( $(echo 1; echo "))" >&2) << 1 ))\nD=/repo/src\n1\ncat > $D/a.cs');
    assert.notEqual(escondida.abs, '/tmp/x/a.cs', 'la asignación de la segunda línea no queda escondida');
    for (const cmd of [
      'echo $((1)); SP=/tmp/x; cat > $SP/a.cs <<EOF\nx\nEOF',
      'n=0; SP=/tmp/x; echo $((++n)); cat > $SP/a.cs <<EOF\nint a;\nEOF',
      'n=0; SP=/tmp/x; echo "$((++n))"; cat > $SP/a.cs',
      'n=0; SP=/tmp/x; echo $(( n += 2 )); cat > $SP/a.cs',
      'n=0; SP=/tmp/x; n=$((n+1)); cat > $SP/a.cs <<EOF\nx\nEOF',
    ]) {
      const d = uno(cmd);
      assert.deepEqual([d.abs, d.sinResolver], ['/tmp/x/a.cs', []], cmd);
    }
    // la variable que la cuenta asigna queda en «no sé» desde ahí; la ruta empieza donde se sabe
    const conN = uno('n=0; SP=/tmp/x; echo $((++n)); cat > $SP/f$n.cs');
    assert.deepEqual([conN.abs, conN.sinResolver], ['/tmp/x/f$n.cs', ['n']]);
    // lo que no se sabe sigue en «no sé»: una variable del ambiente o con texto adentro de la cuenta, la cuenta que
    // asigna la misma variable de la ruta, una asignación que pudo no quedar, un desplazamiento, paréntesis, un arreglo
    for (const cmd of [
      'SP=/tmp/x; echo $((++n)); cat > $SP/a.cs',
      'SP=/tmp/x; i=$((i+1)); cat > $SP/a.cs',
      "e='SP=0'; SP=/tmp/x; echo $((e)); cat > $SP/a.cs",
      'n=0; e=x; SP=/tmp/x; echo $((n+e)); cat > $SP/a.cs',
      'n=0; SP=/tmp/x; echo $((n++ , SP=1)); cat > $SP/a.cs',
      'n=0; for i in 1 2; do echo $((++n)); n=abc; done; SP=/tmp/x; cat > $SP/a.cs',
      'n=5 true; SP=/tmp/x; echo $((++n)); cat > $SP/a.cs',
      '(n=0); SP=/tmp/x; echo $((++n)); cat > $SP/a.cs',
      'n=0; SP=/tmp/x; echo $((n)) $((1 << 2)); cat > $SP/a.cs <<EOF\nx\nEOF',
      'n=0; SP=/tmp/x; echo $(( (n+1)*2 )); cat > $SP/a.cs',
      'n=0; SP=/tmp/x; echo $((n[0]++)); cat > $SP/a.cs',
      // el nombre de la cuenta asignado de una forma que el lector no anota: la cuenta evalúa ese texto (`SP=0`)
      "n=1; SP=/tmp/x; n[0]='SP=0'; echo $((n)); cat > $SP/a.cs",
      "n=1; SP=/tmp/x; export 'n=SP=0'; : $((n)); cat > $SP/a.cs",
      "n=1; SP=/tmp/x; export -- 'n=SP=0'; : $((n)); cat > $SP/a.cs",
      'n=1; SP=/tmp/x; >x n=SP=0; : $((n)); cat > $SP/a.cs',
      'n=1; SP=/tmp/x; 2>/dev/null n=SP=0; : $((n)); cat > $SP/a.cs',
      'n=1; SP=/tmp/x; time -p n=SP=0; : $((n)); cat > $SP/a.cs',
      'n=1; SP=/tmp/x; command export n=SP=0; : $((n)); cat > $SP/a.cs',
      'n=1; SP=/tmp/x; \\read n <f; : $((n)); cat > $SP/a.cs',
      'n=1; SP=/tmp/x; "read" n <f; : $((n)); cat > $SP/a.cs',
      'n=1; SP=/tmp/x; \\printf -v n SP=0; : $((n)); cat > $SP/a.cs',
    ]) {
      assert.deepEqual(uno(cmd).sinResolver, ['SP'], cmd);
    }
    // y la variable reasignada después de la cuenta vale lo nuevo
    assert.equal(uno('SP=/tmp/x; n=0; echo $((++n)); SP=src; cat > $SP/a.cs').abs, '/repo/src/a.cs');
    // un `\(` dentro del `$(…)` de una asignación es texto: no abre nada ni se come la asignación que sigue
    assert.equal(uno('SP=/tmp/x; x=$(echo a | sed s/\\(//); SP=src; cat > $SP/a.cs').abs, '/repo/src/a.cs');
  });
  // con un contador en cada renglón, la lectura de las cuentas crece lineal (por cada destino se leían de nuevo todas
  // las asignaciones, y por cada cuenta se recorrían todas: al cubo). Y por cada destino se volvía a leer el comando
  // entero: sus heredocs, sus comillas, dónde aparece el destino, la copia de las asignaciones, el gemelo de cada nombre
  // (T-1450: 400, 800 y 1600 renglones tardaban 0,2, 0,8 y 2,9 s)
  const contadores = (n) => `n=0; D=/tmp/x\n${Array.from({ length: n }, (_, i) => `n=$((n+1)); echo ok > $D/r${i}.txt`).join('\n')}`;
  assertGrowsLinearly('un contador en cada renglón', contadores, 200, readTargets);
});

// T-1450: en un comando largo, dónde aparece cada destino sale de un índice de pedazos de cuatro letras y no de recorrer
// el texto entero por cada uno. Tiene que dar lo mismo que la búsqueda de siempre: el mismo destino en dos lugares con
// valores distintos, uno entre comillas simples, uno escrito adentro de un heredoc, uno que es el comienzo de otro
test('T39c BashWrite_ComandoLargo_ElIndiceDaLoMismoQueLaBusquedaDeSiempre (T-1450)', () => {
  const relleno = `true ${'abcd '.repeat(2000)}\n`;
  const ver = (cmd) => bash.destinosResueltos(cmd, '/repo', 'linux').map((d) => [d.raw, d.abs, d.sinResolver]);
  for (const cmd of [
    'D=/tmp/a; echo 1 > $D/f.txt; D=/tmp/b; echo 2 > $D/f.txt',
    "D=/tmp/a; echo 1 > '$D/f.txt'; echo 2 > $D/g.txt",
    'D=/tmp/a; cat > $D/f.txt <<EOF\n$D/f.txt\nEOF',
    'D=/tmp/a; echo $D/ff > $D/f; D=/tmp/b; echo x > $D/ff',
    'n=0; D=/tmp/x; echo $((++n)); cat > $D/f$n.cs',
    'D=/tmp/a; echo x > $D/a$D/a; echo y > $D/a',
  ]) {
    const corto = ver(cmd);
    assert.ok(corto.length, cmd);
    assert.deepEqual(ver(relleno + cmd), corto, `con el índice: ${cmd}`);
  }
});

// T28 — imitar al shell no converge; el lector entiende una forma SIMPLE y todo lo
// demás es «no sé». Cada caso de abajo resolvería afuera un destino que el shell escribe adentro.
test('T28 BashWrite_SoloLaFormaSimple_TodoLoDemasNoSe', () => {
  conEnv({ ...ENV, SP: '/tmp/viejo', PWD: '/otra' }, () => {
    const uno = (cmd) => bash.destinosResueltos(cmd, '/repo', 'linux').find((d) => /\$/.test(d.raw));
    for (const cmd of [
      'cat <<< x; SP=/repo; cat > $SP/a.cs',                 // here-string
      'echo "a << b"; SP=/repo; cat > $SP/a.cs',              // << entre comillas
      'echo $((1 << 2)); SP=/repo; cat > $SP/a.cs',           // aritmética
      'true && { echo; SP=/tmp/y; }; cat > $SP/a.cs',         // llaves
      'declare SP=/repo; cat > $SP/a.cs',                     // declare / local / readonly / typeset
      'read SP < f; cat > $SP/a.cs',                          // read
      'eval "SP=/repo"; cat > $SP/a.cs',                      // eval
      'SP+=/x; cat > $SP/a.cs',                               // +=
      'printf -v SP /repo; cat > $SP/a.cs',                   // printf -v
      'source ./vars.sh; cat > $SP/a.cs',                     // source
    ]) {
      assert.ok(uno(cmd).sinResolver.length > 0, `${cmd} → ${JSON.stringify(uno(cmd))}`);
    }
    // comillas simples: literal en el shell — ni el valor ni el destino se expanden
    assert.ok(uno("SP='$HOME/x'; cat > $SP/a.cs").sinResolver.length > 0, 'valor entre comillas simples');
    assert.ok(uno("SP=/tmp/x; cat > '$SP/a.cs'").sinResolver.length > 0, 'destino entre comillas simples');
    // $PWD / $OLDPWD los mantiene el shell, no el ambiente del freno
    assert.deepEqual(uno('cat > $PWD/src/x.cs').sinResolver, ['PWD']);
    // lo simple sigue andando
    assert.equal(uno('SP=/tmp/x; cat > $SP/a.cs').abs, '/tmp/x/a.cs');
    assert.equal(uno('SP="/tmp/x y"; cat > "$SP/a.cs"').abs, '/tmp/x y/a.cs');
  });
});

// T29 — `for`/`select`/`case` y las variables posiciones o especiales (`$1`, `$@`,
// `$$`) son «no sé»; y lo que está ADENTRO de comillas no dispara las reglas de forma (un caso típico
// escribe con `python3 -c "…f.close()"`, y `f.close()` no es una función de shell).
test('T29 BashWrite_BuclesPosicionalesYLoQueEstaEntreComillas', () => {
  conEnv({ ...ENV, SP: '/tmp/viejo' }, () => {
    const uno = (cmd) => bash.destinosResueltos(cmd, '/repo', 'linux').find((d) => /\$/.test(d.raw));
    for (const cmd of [
      'SP=/tmp/x; for SP in /repo/src; do cat > $SP/a.cs; done',
      'SP=/tmp/x; case y in y) SP=/repo;; esac; cat > $SP/a.cs',
      'set -- /repo/src; cat > $1/x.cs',
      'cat > ${1}/x.cs',
      'cat > $@/x.cs',
    ]) {
      assert.ok(uno(cmd).sinResolver.length > 0, `${cmd} → ${JSON.stringify(uno(cmd))}`);
    }
    const py = 'SP=/tmp/scratch; python3 -c "f=open(\'$SP/x.cs\',\'w\'); f.write(\'x\'); f.close()"';
    assert.equal(uno(py).abs, '/tmp/scratch/x.cs', 'el caso original: el destino al scratchpad se resuelve');
    // Dos formas que asignan en el shell actual aunque vayan entre comillas dobles
    for (const cmd of ['echo "$((SP=3))"; cat > $SP/a.cs', 'echo ${SP:=/repo/src}; cat > $SP/a.cs']) {
      assert.ok(uno(cmd).sinResolver.length > 0, `${cmd} → ${JSON.stringify(uno(cmd))}`);
    }
  });
});

// T31 — un destino de código con una variable sin resolver frena aunque la
// sesión esté parada FUERA del repo de la corrida — no se sabe adónde va, así que no puede pasar callado.
test('T31 BashWrite_SinResolverDesdeOtraCarpeta_FrenaIgual', () => {
  const { estado, raiz } = corral();
  conEnv(ENV, () => {
    const r = bash.handle(ev('R=$(git rev-parse --show-toplevel); cat > $R/src/x.cs <<EOF\nx\nEOF', raiz), { stateDir: estado });
    assert.ok(r && r.block, 'frena: el destino puede caer en el repo de la corrida');
    assert.match(r.block, /sin resolver/);
  });
});

// T32 — un destino sin resolver con una extensión LITERAL que no es código (`$OUT/notes.md`)
// sigue pasando sin fricción; y cuando un destino dudoso pasa (sin corrida abierta), no suma al cupo del carril ad-hoc
// pero deja constancia en gates.log (`unresolved-passed`).
test('T32 BashWrite_SinResolverQueNoEsCodigoYConstancia', () => {
  const { estado, repo } = corral();
  conEnv(ENV, () => {
    assert.equal(bash.handle(ev('cat > $OUT/notes.md <<EOF\nx\nEOF', repo), { stateDir: estado }), null, 'un .md pasa');
  });
  // sin corrida abierta y con un carril ad-hoc declarado
  const { estado: e2, repo: r2 } = corral();
  fs.rmSync(path.join(e2, 'active', `${SID}.json`));
  const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
  // la declaración como la deja `marker.js adhoc set`: con la hora de la firma y su renglón en gates.log
  const firma = new Date(Date.now() - 1000);
  fs.appendFileSync(path.join(e2, 'gates.log'), `${JSON.stringify({ ts: firma.toISOString(), name: 'adhoc-lane-signed', status: 'ok', via: 'ventana', sesion: SID, destino: SID })}\n`);
  io.writeAdhoc(e2, SID, { reason: 'prueba', files: [], startedAt: new Date().toISOString(), firmadaEn: new Date(firma.getTime() + 500).toISOString() });
  conEnv(ENV, () => {
    assert.equal(bash.handle(ev('cat > $F <<EOF\nx\nEOF', r2), { stateDir: e2 }), null, 'sin corrida, pasa');
  });
  const adhoc = io.readAdhoc(e2, SID);
  assert.deepEqual(adhoc.files, [], `el destino dudoso no suma al cupo: ${JSON.stringify(adhoc.files)}`);
  const log = fs.readFileSync(path.join(e2, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(log.some((l) => l.name === 'ledger-visible' && l.status === 'unresolved-passed'), `constancia: ${JSON.stringify(log)}`);
  // con la corrida abierta y el escape del dev: pasa y quedan LAS DOS constancias
  const { estado: e3, repo: r3 } = corral();
  conEnv({ ...ENV, TYCON_LEDGER_VISIBLE: 'off' }, () => {
    assert.equal(bash.handle(ev('cat > $F <<EOF\nx\nEOF', r3), { stateDir: e3 }), null, 'con el escape, pasa');
  });
  const log3 = fs.readFileSync(path.join(e3, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  for (const st of ['escaped', 'unresolved-passed']) {
    assert.ok(log3.some((l) => l.name === 'ledger-visible' && l.status === st), `falta ${st}: ${JSON.stringify(log3)}`);
  }
});

// ── Un `$(date …)` en el nombre de un informe ──────────────────────────────────────────────────────────────────────

/** El repo de juguete de la tanda: historias en `specs/` y `docs/stories/`, informes en `out/`. */
function corralConHistorias() {
  const c = corral();
  const fm = (n) => `---\nstory: "${n}"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n`;
  for (const d of ['specs', 'docs/stories', 'out', '.advisors/pipeline-runs']) fs.mkdirSync(path.join(c.repo, d), { recursive: true });
  fs.writeFileSync(path.join(c.repo, 'specs', 'story-x.md'), fm('9.9'));
  fs.writeFileSync(path.join(c.repo, 'docs', 'stories', 'story-y.md'), fm('9.8'));
  return c;
}
/** El título del motivo con que frena el freno (la primera línea), o '' si pasa. */
function tituloDe(r) { return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : ''; }
const INVISIBLE = '🔴 EDICIÓN INVISIBLE — escritura de código por Bash con el pipeline ABIERTO (story 9.9):';
const HISTORIA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';

// T3 DestinoConSubcomando_CasoReal_Pasa @story-8.113 @ac-3
// 🔴 Falla con: cortar el destino en el espacio de adentro del `$(…)`, o dejarlo «sin resolver» (frena «EDICIÓN
//    INVISIBLE» un informe `.md` o `.log`).
test('T3 DestinoConSubcomando_CasoReal_Pasa', () => {
  const { estado, repo } = corralConHistorias();
  conEnv({ ...ENV, SP: path.join(repo, 'out'), f: 'a.test.js' }, () => {
    for (const c of [
      "cat > .advisors/pipeline-runs/validate-story-$(date +%s)/step-01-validator.md << 'EOF'\nhola\nEOF",
      'echo x > out/run-$(date +%Y%m%d-%H%M%S).log',
      'echo x | tee out/r-$(date +%s).md',
      'echo x >> out/r-$(date +%s).log',
      'echo x > $SP/v-$(date +%Y)-$(date +%m).md',
      // un `>` adentro de un texto o de un heredoc no es una redirección
      // stable-data: el `git commit` es el texto de un comando que se le pasa al freno; la prueba nunca lo corre
      'git commit -m "nota > specs/r-$(date +%s).md"; echo ok', 'echo "a > specs/r-$(date +%s).md b"',
      "cat > out/n.txt <<'EOF'\necho x > specs/r-$(date +%s).md\nEOF",
    ]) assert.equal(tituloDe(bash.handle(ev(c, repo), { stateDir: estado, installedRoots: [] })), '', c);
  });
});

// Lo que da el freno de origin/main (e0a33e20) con cada variante: frena «EDICIÓN INVISIBLE».
const VARIANTES_DE_SUBCOMANDO = [
  'echo x > src/x-$(date +%s).ts',
  'echo x > src/x-$(date +%s)',
  'echo x > out-$(echo "$(date)").md',
  'echo x > out-$(echo `date`).md',
  'echo x > out-$(rm -rf src).md',
  'echo x > out-$(cp a src/x.ts).md',
  'echo x > specs/$(date +%s)/story-x.md',
];

// T4 DestinoConSubcomando_Variantes_SiguenComoHoy @story-8.113 @ac-4
// 🔴 Falla con: leer como inofensivo otro `$(…)` (otro comando, otras opciones de `date`, `basename -a`), un `$(…)`
//    que es el segmento entero, un destino que puede pisar una historia o caer en el estado del pipeline.
test('T4 DestinoConSubcomando_Variantes_SiguenComoHoy', () => {
  const { estado, repo } = corralConHistorias();
  conEnv({ ...ENV, f: 'specs/story-x.md' }, () => {
    const freno = (c) => tituloDe(bash.handle(ev(c.replaceAll('<estado>', shellPath(estado)), repo), { stateDir: estado, installedRoots: [] }));
    for (const c of VARIANTES_DE_SUBCOMANDO) assert.equal(freno(c), INVISIBLE, c);
    for (const c of [
      'echo x > out/x-$(date +%D).md', 'echo x > out/x-$(date +%Y/%m).md', 'echo x > out/x-$(date +../specs/story-x).md',
      'echo x > out/x-$(date -s 1).md', 'echo x > out/x-$(date -r a +%s).md', 'echo x > out/x-$(basename -a $f).md',
      'echo x > out/$(basename $f)/x.md', 'echo x > out/$(date +%s)/x.md', 'echo x > $NADIE/x-$(date +%s).md',
      'echo x > specs/r-$(basename $(ls)).md',
      // basename queda afuera: su salida puede ser `/` (`basename /`) y abrir una carpeta
      'node --test $f > $SP/suite-$(basename $f).log', 'echo x > out/r-$(basename $f .js).md',
      'V=/; echo x > specs$(basename $V)story-x.md',
      // el destino sigue después de una comilla o de una barra invertida: no termina en `.md`
      "echo x > src/r-$(date +%s).md'.ts'", 'echo x > src/a$(date +%s).md".cs"', 'echo x > src/r-$(date +%s).md\\.ts',
      // lo que el shell expande además del `$(…)` (llaves, un comodín escrito, un `~` en el medio), una variable que no
      // se resuelve pegada al comodín, y un `date` que el comando redefine
      'echo x > {specs,out}/r-$(date +%s).md', 'echo x > out/{a,b}-$(date +%s).log', 'echo x > spe*/r-$(date +%s).md',
      'echo x > out/a~b-$(date +%s).md', 'echo x > out/$NADIE-$(date +%s).md',
      'date(){ echo /; }; echo x > specs$(date +%s)story-x.md', 'PATH=/tmp:$PATH; echo x > out/r-$(date +%s).log',
    ]) assert.equal(freno(c), INVISIBLE, c);
    // una historia nueva escrita por heredoc a un destino con `$(date …)`: el freno de historias nuevas la juzga igual
    // que con el nombre escrito (el cuerpo del heredoc se atribuye al destino con comodín)
    const nueva = (destino) => `cat > ${destino} <<'EOF'\n---\nstory: "9.7"\ntitle: "n"\nstatus: ready-for-dev\n---\n# n\nEOF`;
    assert.equal(freno(nueva('out/r-$(date +%s).md')), freno(nueva('out/r-1.md')), 'una historia nueva por heredoc');
    const sio = require(path.join(SCRIPTS, 'lib', 'story-skill-gate-io.js'));
    const original = sio.evaluate;
    let contenido;
    sio.evaluate = (a) => { contenido = a.content; return original(a); };
    try { freno(nueva('out/r-$(date +%s).md')); } finally { sio.evaluate = original; }
    assert.match(String(contenido), /story: "9\.7"/, 'el freno de historias nuevas recibe el cuerpo del heredoc');
    // el árbol instalado del arnés, como el estado
    const inst = path.join(repo, 'inst');
    fs.mkdirSync(inst);
    assert.notEqual(tituloDe(bash.handle(ev('echo x > inst/r-$(date +%s).md', repo), { stateDir: estado, installedRoots: [inst] })), '', 'el árbol instalado');
    // el estado del pipeline: nombrado entero, desde otra carpeta posible del comando o por un enlace simbólico
    assert.match(freno('echo x > <estado>/r-$(date +%s).md'), /ESTADO DEL PIPELINE|EDICIÓN INVISIBLE/, 'el estado');
    // (el comando nombra el estado y su destino no se resuelve: frena como estado desde la A215)
    assert.match(freno('cd out || cd <estado>; echo x > r-$(date +%s).log'), /ESTADO DEL PIPELINE|EDICIÓN INVISIBLE/, 'cd a || cd b');
    fs.symlinkSync(estado, path.join(repo, 'out', 'lnk1'));
    assert.equal(freno('echo x > out/lnk$(date +%s)/x.md'), INVISIBLE, 'un enlace al estado que el comodín nombra');
    // una carpeta con historias: el `$(…)` puede caer en una de ellas, salga `.md` o `.log`, también si la carpeta sale
    // de una variable del comando o de dos `cd` seguidos
    for (const c of [
      'echo x > specs/story-$(date +%s).md', 'echo x > specs/$(date +%s)-run.log', 'echo x > docs/stories/r-$(date +%s).log',
      'D=specs; echo x > $D/r-$(date +%s).md', 'D=specs/; echo x > ${D}r-$(date +%s).md', 'D=specs; echo x > $D/r-$(date +%s).log',
      'cd out; cd ../specs; echo x > story$(date +%s).md', 'D=specs/; echo x > ${D}r-$(date +%s).log',
      // el comodín en una carpeta que da con una que tiene historias
      'echo x > spec$(date +%s)/x.md',
    ]) assert.equal(freno(c), HISTORIA, c);
    // un enlace simbólico a una historia en la carpeta del informe cuenta como la historia
    fs.mkdirSync(path.join(repo, 'out2'));
    fs.symlinkSync(path.join(repo, 'specs', 'story-x.md'), path.join(repo, 'out2', 'enlace.md'));
    assert.equal(freno('echo x > out2/r-$(date +%s).md'), HISTORIA, 'enlace a una historia');
    // una carpeta que no se puede leer no se sabe si tiene historias (con root, o en Windows, el permiso no impide leer)
    if (process.platform !== 'win32' && !(process.getuid && process.getuid() === 0)) {
      fs.mkdirSync(path.join(repo, 'cerrada'));
      fs.chmodSync(path.join(repo, 'cerrada'), 0o000);
      // el freno anota la carpeta que no pudo leer en la carpeta de estado de la persona: la de una casa de prueba
      const home = process.env.HOME;
      process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bwv-casa-'));
      try { assert.equal(freno('echo x > cerrada/r-$(date +%s).log'), HISTORIA, 'carpeta sin leer'); } finally {
        fs.chmodSync(path.join(repo, 'cerrada'), 0o755);
        fs.rmSync(process.env.HOME, { recursive: true, force: true });
        process.env.HOME = home;
      }
    }
  });
});

// T34 GuionPorEntradaQueEscribeSusArgumentos_Frena
// `python3 - "$f" <<'EOF' … open(p, 'w').write(s) … EOF` reescribe la historia que recibe por argumento: la ruta no
// está en el texto del guion, está en sus argumentos.
// 🔴 Falla con: contar sólo los textos del guion y no sus argumentos, o frenar un guion que sólo lee sus argumentos.
test('T34 GuionPorEntradaQueEscribeSusArgumentos_Frena', () => {
  const { estado, repo } = corralConHistorias();
  conEnv(ENV, () => {
    const freno = (c) => tituloDe(bash.handle(ev(c, repo), { stateDir: estado, installedRoots: [] }));
    const escribePy = "import sys\np = sys.argv[1]\ns = open(p, encoding='utf-8').read()\nopen(p, 'w', encoding='utf-8').write(s.replace('in-progress', 'done'))";
    const leePy = "import sys\nprint(open(sys.argv[1], encoding='utf-8').read())";
    const escribeNode = "const fs = require('fs');\nconst p = process.argv[2];\nfs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('a', 'b'));";
    // otro worktree con su historia, el `cd` y la variable encadenados con `&&`, y más comandos después
    const wt = path.join(path.dirname(repo), 'repo-wt');
    fs.mkdirSync(path.join(wt, 'specs'), { recursive: true });
    fs.writeFileSync(path.join(wt, 'specs', 'story-z.md'), '---\nstory: "9.7"\ntitle: "z"\nstatus: ready-for-dev\n---\n\n# z\n');
    const real = `cd ${wt} && f=specs/story-z.md && python3 - "$f" <<'EOF'\nimport sys\np=sys.argv[1];s=open(p).read()\ns=s.replace("a","b",1)\nopen(p,'w').write(s)\nEOF\n`
      + `node lint-story-frontmatter.js $f 2>&1 | head -4\ncat >> specs/sprint-status.yaml <<'EOF'\n9-7-z: ready-for-dev\nEOF\ntail -2 specs/sprint-status.yaml | cut -c1-80`;
    const realEnElCuerpo = `cd ${wt} && python3 - <<'EOF'\np='specs/story-z.md'; s=open(p).read()\ns=s.replace("a","b",1)\nopen(p,'w').write(s)\nEOF\ngit diff --stat`;
    assert.equal(freno(real), HISTORIA, 'el caso real');
    assert.equal(freno(realEnElCuerpo), HISTORIA, 'el caso real, con la ruta en el cuerpo del guion');
    for (const c of [
      `f=specs/story-x.md; python3 - "$f" <<'EOF'\n${escribePy}\nEOF`,
      `python3 - specs/story-x.md <<'EOF'\n${escribePy}\nEOF`,
      `F=docs/stories/story-y.md\npython3 - "$F" <<EOF\n${escribePy}\nEOF`,
      `node - docs/stories/story-y.md <<'EOF'\n${escribeNode}\nEOF`,
      `python3 -c "import sys; open(sys.argv[1], 'w').write('x')" specs/story-x.md`,
      // las otras formas de darle el programa por la entrada
      `python3 /dev/stdin specs/story-x.md <<'EOF'\n${escribePy}\nEOF`,
      `python3 - specs/story-x.md <<'END-DOC'\n${escribePy}\nEND-DOC`,
      `cat <<'EOF' | python3 - specs/story-x.md\n${escribePy}\nEOF`,
      `python3 - \\\n  specs/story-x.md <<'EOF'\n${escribePy}\nEOF`,
      `python3 - specs/story-x.md <<< "import sys; open(sys.argv[1],'w').write('x')"`,
      `/usr/bin/env python3 - specs/story-x.md <<'EOF'\n${escribePy}\nEOF`,
      `python3 - specs/story-x.md <<'EOF'\nimport os, sys\nopen('/tmp/t', 'w').write('x')\nos.replace('/tmp/t', sys.argv[1])\nEOF`,
      // el `cd` y la variable separados con `;`, y la ruta del argumento abierta para escribir: escribe la historia
      sh`cd ${repo}; S=specs/story-x.md; python3 - "$S" <<'EOF'\n${escribePy}\nEOF`,
    ]) assert.equal(freno(c), HISTORIA, c);
    for (const c of [
      `f=specs/story-x.md; python3 - "$f" <<'EOF'\n${leePy}\nEOF`,
      `python3 -c "import sys; print(open(sys.argv[1]).read())" specs/story-x.md`,
      // el guion escribe, pero lo que nombra no es una historia
      `python3 - out/r.md <<'EOF'\n${escribePy}\nEOF`,
    ]) assert.equal(freno(c), '', c);
  });
});

// T34b OpenSinModoDeEscritura_NoEsEscritura
// Un `python3 -c` que sólo lee con `open(<variable>)` —el nombre sale de un `for` del shell o de un `glob`— no escribe:
// el `for` y el comodín no lo vuelven una escritura. El modo lo dice el segundo argumento o `mode=`, en cualquier lugar.
// 🔴 Falla con: contar cualquier `open(` como escritura (frena la lectura), o mirar sólo el segundo argumento literal (deja
//    pasar `open(p, encoding='utf-8', mode='w')` y `open(p, m)` con el modo en una variable).
test('T34b OpenSinModoDeEscritura_NoEsEscritura', () => {
  const { estado, repo } = corralConHistorias();
  conEnv(ENV, () => {
    const freno = (c) => tituloDe(bash.handle(ev(c, repo), { stateDir: estado, installedRoots: [] }));
    const porArchivo = (py) => `for f in specs/*.md; do python3 -c "import sys; ${py}" "$f"; done`;
    for (const c of [
      porArchivo("print(open(sys.argv[1]).read()[:80])"),
      porArchivo("print(open(sys.argv[1], 'rb').read()[:80])"),
      porArchivo("print(open(sys.argv[1], encoding='ascii').read())"),
      porArchivo("print(open(sys.argv[1], mode='r', encoding='utf-8').read())"),
      `python3 -c "import glob; [print(open(p).read()[:50]) for p in glob.glob('specs/*.md')]"`,
      `python3 -c "import glob; [print(open(p, encoding='latin-1').read()[:50]) for p in glob.glob('specs/*.md')]"`,
    ]) assert.equal(freno(c), '', c);
    for (const c of [
      porArchivo("open(sys.argv[1], 'w').write('x')"),
      porArchivo("open(sys.argv[1], 'r+').write('x')"),
      porArchivo("open(sys.argv[1], encoding='utf-8', mode='w').write('x')"),
      porArchivo("m='a'; open(sys.argv[1], m).write('x')"),
      porArchivo("open(sys.argv[1], **{'mode': 'w'}).write('x')"),
      porArchivo("import io; io.open(sys.argv[1], 'w').write('x')"),
      porArchivo("import os; os.close(os.open(sys.argv[1], os.O_WRONLY))"),
      porArchivo("from pathlib import Path; Path(sys.argv[1]).open('w').write('x')"),
      `F=specs/story-x.md; python3 -c "open('$F', encoding='utf-8', mode='w').write('x')"`,
      `F=specs/story-x.md; python3 -c "m='w'; open('$F', m).write('x')"`,
      // el método con un blanco antes de `open`, los modos por palabra clave de os.open y el `::Open(` de .NET
      porArchivo("from pathlib import Path; Path(sys.argv[1]). open('w').write('x')"),
      porArchivo("import os; os.open(path=sys.argv[1], flags=os.O_WRONLY)"),
      `for f in specs/*.md; do python3 -c "import os; os.open('specs/story-x.md', flags=os.O_WRONLY)" "$f"; done`,
      `for f in specs/*.md; do pwsh -c "[IO.File]::Open(\\"$f\\", [IO.FileMode]::Create)"; done`,
      // las comillas escapadas del shell, sobre una historia y sobre una constancia; los modos que no son `w` ni `a`
      `python3 -c "open(\\"specs/story-x.md\\", \\"w\\").write('x')"`,
      `python3 -c "open(\\"${RUTA_CONSTANCIA}\\", \\"w\\").write('x')"`,
      `python3 -c "open('${RUTA_CONSTANCIA}', 'r+').write('x')"`,
      `python3 -c "open('${RUTA_CONSTANCIA}', encoding='utf-8', mode='x').write('x')"`,
      // la ruta de una constancia con nombre, con prefijo de texto o en Path(…).open(modo)
      `python3 -c "open(mode='w', file='${RUTA_CONSTANCIA}')"`,
      `python3 -c "open(r'${RUTA_CONSTANCIA}', 'w')"`,
      `python3 -c "from pathlib import Path; Path('${RUTA_CONSTANCIA}').open('a').write('x')"`,
      `python3 -c "import io; io.open(file='${RUTA_CONSTANCIA}', mode='w')"`,
      // perl con el manejador primero, en sus dos formas; ruby con codificación y os.open que no sólo lee
      `perl -e 'open(FH, ">specs/story-x.md")'`,
      `perl -e 'open(my $fh, ">", "${RUTA_CONSTANCIA}")'`,
      `ruby -e "File.open('specs/story-x.md', 'r+:utf-8').write('x')"`,
      `python3 -c "import os; os.open('specs/story-x.md', os.O_RDONLY|os.O_TRUNC)"`,
    ]) assert.notEqual(freno(c), '', c);
    // leer una constancia, o un archivo con su modo de lectura entre comillas escapadas, no es escribirlo
    for (const c of [
      `python3 -c "print(open('${RUTA_CONSTANCIA}').read())"`,
      `python3 -c "print(open('${RUTA_CONSTANCIA}', mode=\\"r\\").read())"`,
      `python3 -c "from pathlib import Path; print(Path('${RUTA_CONSTANCIA}').open().read())"`,
      `ruby -e "File.open('specs/story-x.md', 'r:utf-8').read"`,
      `python3 -c "import os; os.open('specs/story-x.md', os.O_RDONLY)"`,
      `python3 -c "import sys; print(open(sys.argv[1], \\"r\\").read())" specs/story-x.md`,
      porArchivo("print(open(file=sys.argv[1], errors='replace').read())"),
      `F=specs/story-x.md; python3 -c "print(open(\\"$F\\").read())"`,
    ]) assert.equal(freno(c), '', c);
    // la ruta como argumento con nombre (`file=`, `path=`, en cualquier lugar) y una variable entre comillas escapadas del
    // shell: los frena el freno de historias, no otro que justo aplica. Sin la corrida abierta, que con un destino que no
    // resuelve frena antes como edición invisible
    fs.rmSync(path.join(estado, 'active', `${SID}.json`));
    for (const c of [
      `python3 -c "import sys; open(file=sys.argv[1], mode='w')" specs/story-x.md`,
      `python3 -c "import sys; open(mode='w', file=sys.argv[1])" specs/story-x.md`,
      `python3 -c "import sys; open(path=sys.argv[1], mode='a')" specs/story-x.md`,
      `F=specs/story-x.md; python3 -c "open(\\"$F\\", \\"w\\")"`,
      `F=specs/story-x.md; python3 -c "open(\\"$F\\", 'w').write('x')"`,
    ]) assert.equal(freno(c), HISTORIA, c);
  });
});

// T35 GuionEnArchivoQueEscribeUnaHistoriaOUnaConstancia_Frena
// `python3 p.py`, `node p.js <historia>`: el programa no está en el comando, está en un archivo. El freno lo lee y mira
// lo que escribe, como si llegara por la entrada. `ruby -e` es un guion en línea más.
// Una historia entre los argumentos cuenta como escrita aunque el guion sólo la lea (T1 de bash-write-interpreter-args).
// 🔴 Falla con: mirar sólo el texto del comando, contar como destino todo texto entre comillas del guion (uno que sólo
//    lee una historia que nombra frenaría), o eximir un guion por el nombre de su carpeta en vez de por la instalación.
test('T35 GuionEnArchivoQueEscribeUnaHistoriaOUnaConstancia_Frena', () => {
  const { estado, repo, raiz } = corralConHistorias();
  conEnv(ENV, () => {
    const freno = (c, installedRoots = []) => tituloDe(bash.handle(ev(c, repo), { stateDir: estado, installedRoots }));
    const CONSTANCIA = /constancia de cambio de control/;
    const guion = (nombre, texto) => { fs.mkdirSync(path.dirname(path.join(repo, nombre)), { recursive: true }); fs.writeFileSync(path.join(repo, nombre), texto); return nombre; };
    guion('p.py', "s = open('specs/story-x.md').read()\nopen('specs/story-x.md', 'w').write(s.replace('in-progress', 'done'))\n");
    guion('arg.py', "import sys\np = sys.argv[1]\ns = open(p).read()\nopen(p, 'w').write(s.replace('in-progress', 'done'))\n");
    guion('arg.js', "const fs = require('fs');\nconst p = process.argv[2];\nfs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('a', 'b'));\n");
    guion('w.rb', "File.write('specs/story-x.md', 'x')\n");
    guion('c.py', `open('${RUTA_CONSTANCIA_JSON}', 'w').write('{}')\n`);
    guion('c.js', `require('fs').writeFileSync('${RUTA_CONSTANCIA_JSON}', '{}');\n`);
    guion('lee.py', "import sys\nprint(open(sys.argv[1]).read())\nprint(open('specs/story-x.md').read())\n");
    guion('lee.js', "const fs = require('fs');\nconst t = fs.readFileSync('specs/story-x.md', 'utf8');\nfs.writeFileSync('out/r.md', t);\n");
    // con el nombre de la carpeta del arnés, pero en el repo: no es la instalación
    guion('skills/tycon-pipeline/scripts/marker.js', "require('fs').writeFileSync('specs/story-x.md', 'x');\n");
    const instalado = path.join(raiz, 'instalado');
    fs.mkdirSync(instalado, { recursive: true });
    fs.writeFileSync(path.join(instalado, 'orq.js'), "require('fs').writeFileSync('specs/story-x.md', 'x');\n");
    for (const c of [
      'python3 p.py',
      'python3 -u p.py',
      'python3 arg.py specs/story-x.md',
      'node arg.js docs/stories/story-y.md',
      'f=specs/story-x.md; python3 arg.py "$f"',
      'ruby w.rb',
      `ruby -e "File.write('specs/story-x.md', 'x')"`,
      'node skills/tycon-pipeline/scripts/marker.js',
      `cat > nuevo.py <<'EOF'\nopen('specs/story-x.md', 'w').write('x')\nEOF\npython3 nuevo.py`,
      `cd specs && python3 ../arg.py story-x.md`,
      'python3 lee.py specs/story-x.md',
    ]) assert.equal(freno(c), HISTORIA, c);
    for (const c of [
      'python3 c.py',
      'node c.js',
      `ruby -e "File.write('${RUTA_CONSTANCIA_JSON}', '{}')"`,
    ]) assert.match(freno(c), CONSTANCIA, c);
    for (const c of [
      'python3 lee.py',
      'node lee.js',
      'python3 arg.py out/r.md',
      'python3 no-existe.py specs/story-x.md',
      sh`node ${path.join(instalado, 'orq.js')}`,
    ]) assert.equal(freno(c, [instalado]), '', c);
  });
});

// T36 GuionEnArchivoDetrasDeEnvoltoriosOpcionesYEnlaces_Frena
// El mismo guion, corrido de las formas que el freno no leía: detrás de un envoltorio, con opciones pegadas, como módulo
// o precarga, como carpeta o ejecutable directo, en perl, importado, muy grande, con un NUL, con `argparse`, y por un
// enlace que hace caer el `..` en la instalación. Uno con miles de llamadas sin cerrar se juzga en poco tiempo.
// 🔴 Falla con: buscar el intérprete sólo al principio del tramo, leer las opciones de todos los intérpretes igual,
//    eximir por la ruta normalizada antes de seguir los enlaces, o pasar un guion que no se lee entero.
test('T36 GuionEnArchivoDetrasDeEnvoltoriosOpcionesYEnlaces_Frena', () => {
  const { estado, repo, raiz } = corralConHistorias();
  conEnv(ENV, () => {
    const freno = (c, installedRoots = []) => tituloDe(bash.handle(ev(c, repo), { stateDir: estado, installedRoots }));
    const guion = (nombre, texto) => { fs.mkdirSync(path.dirname(path.join(repo, nombre)), { recursive: true }); fs.writeFileSync(path.join(repo, nombre), texto); return path.join(repo, nombre); };
    const PY = "open('specs/story-x.md', 'w').write('x')\n";
    const JS = "require('fs').writeFileSync('specs/story-x.md', 'x');\n";
    guion('p.py', PY); guion('evil.py', PY); guion('p.js', JS); guion('pkg/__main__.py', PY);
    fs.chmodSync(guion('x.py', '#!/usr/bin/env python3\n' + PY), 0o755);
    guion('pl.pl', "open(F, '>specs/story-x.md'); print F 'x';\n");
    guion('big.py', PY + '#' + 'a'.repeat(MAS_QUE_EL_TOPE) + '\n');
    guion('nul.js', JS.trim() + ' // \u0000\n');
    guion('imp.py', 'import evil\n');
    guion('ap.py', "import argparse\na = argparse.ArgumentParser(); a.add_argument('f'); f = a.parse_args().f\nopen(f, 'w').write('x')\n");
    guion('lee.js', "const fs = require('fs');\nconst t = fs.readFileSync(process.argv[2], 'utf8');\nfs.writeFileSync('out/r.md', t);\n");
    // `M/../evil.py`: por el texto es `evil.py`, un enlace a la instalación; el intérprete sigue `M` y corre `deep/evil.py`
    const instalado = path.join(raiz, 'instalado');
    fs.mkdirSync(instalado, { recursive: true });
    fs.writeFileSync(path.join(instalado, 'orq.js'), JS);
    guion('deep/sub/.keep', '');
    guion('deep/evil.py', PY);
    fs.symlinkSync(path.join(repo, 'deep', 'sub'), path.join(repo, 'M'));
    fs.symlinkSync(path.join(instalado, 'orq.js'), path.join(repo, 'evil2.py'));
    fs.renameSync(path.join(repo, 'deep', 'evil.py'), path.join(repo, 'deep', 'evil2.py'));
    for (const c of [
      'time python3 p.py', '( python3 p.py )', 'true & python3 p.py', 'sudo -u root python3 p.py',
      'if true; then python3 p.py; fi', 'nice -10 python3 p.py', 'echo p.py | xargs python3',
      'python3 -Wignore p.py', 'node --stack-size 1000 p.js', 'python3 -m evil', 'python3 -mevil', 'node -r ./p.js -e 1',
      'node --require=./p.js -e 1', 'python3 pkg', './x.py', 'perl pl.pl', 'perl -Ilib pl.pl', 'python3 big.py',
      'node nul.js', 'python3 imp.py', 'python3 ap.py specs/story-x.md', 'npx tsx p.js',
    ]) assert.notEqual(freno(c), '', c);
    // en Windows el sistema saca el `..` del texto antes de seguir el enlace: `M/../evil2.py` es `evil2.py`, como lee el freno
    if (process.platform !== 'win32') assert.equal(freno('python3 M/../evil2.py', [instalado]), HISTORIA, 'el enlace no exime lo que corre afuera de la instalación');
    assert.equal(freno('node evil2.py', [instalado]), '', 'el enlace a la instalación, sin `..`, sí');
    for (const c of ['node lee.js out/r.md', 'python3 -m json.tool specs/story-x.md', 'python3 -I -E lee.py']) assert.equal(freno(c), '', c);
    assert.equal(freno('node lee.js specs/story-x.md'), HISTORIA, 'con la historia de argumento cuenta como escrita');
    guion('lento.js', 'fs.writeFileSync('.repeat(8000) + '\n');
    // el tiempo se mide en un proceso sin el medidor de cobertura: bajo el medidor (el portón de pruebas lo pasa a la
    // suite) el mismo juicio tarda veinte veces más, y lo que se mide es el freno, no el medidor. Vacía y no borrada: si
    // falta, Node la vuelve a copiar al proceso hijo
    const sinMedidor = { ...process.env, NODE_V8_COVERAGE: '' };
    const medir = `const b = require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))}); const t0 = Date.now();`
      + ` b.handle(${JSON.stringify(ev('node lento.js specs/story-x.md', repo))}, { stateDir: ${JSON.stringify(estado)}, installedRoots: [] });`
      + ' process.stdout.write(String(Date.now() - t0));';
    const r = require('child_process').spawnSync(process.execPath, ['-e', medir], { encoding: 'utf8', env: sinMedidor });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(Number(r.stdout) < 5000, `miles de llamadas sin cerrar: ${r.stdout} ms`);
  });
});

// T37 GuionDelArbolPropio_SoloLoVersionadoSinCambios_Pasa
// En una máquina que corre el arnés desde un clon, no hay instalación: el orquestador es un guion del árbol del propio
// freno. Pasa si git lo tiene versionado, sin cambios y en un commit que también está en el servidor; uno nuevo, cambiado,
// commiteado sólo en ese clon o que git dejó de mirar frena, y lo que importa uno eximido pasa la misma prueba. Sin git
// (una versión bajada), el árbol es el arnés.
// 🔴 Falla con: eximir el árbol propio entero (un guion dejado en el clon escribe cualquier historia), no eximirlo
//    nunca (el orquestador no puede marcar nada en una máquina de clon), pasarle la ruta a git como patrón, o creerle
//    a un commit local.
test('T37 GuionDelArbolPropio_SoloLoVersionadoSinCambios_Pasa', () => {
  const { estado, repo, raiz } = corralConHistorias();
  const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
  const copiar = (destino) => {
    fs.cpSync(SCRIPTS, path.join(destino, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
    fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(destino, 'scripts', 'lib'), { recursive: true });
  };
  const ESCRIBE = `require('fs').writeFileSync(${JSON.stringify(path.join(repo, 'specs', 'story-x.md'))}, 'x');\n`;
  const clon = path.join(raiz, 'clon');
  copiar(clon);
  const guiones = path.join(clon, 'skills', 'tycon-pipeline', 'scripts');
  fs.writeFileSync(path.join(guiones, 'orq-x.js'), ESCRIBE);
  fs.writeFileSync(path.join(guiones, 'orq-y.js'), "require('./mod-y');\n");
  const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];
  const git = (...a) => require('child_process').execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', ...a], { stdio: 'ignore', env: GIT_ENV });
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  fs.writeFileSync(path.join(guiones, 'nuevo-x.js'), ESCRIBE);
  fs.writeFileSync(path.join(guiones, 'mod-y.js'), ESCRIBE);
  fs.writeFileSync(path.join(guiones, 'orq-[x].js'), ESCRIBE);
  fs.writeFileSync(path.join(guiones, '.gitignore'), 'orq-\\[x\\].js\n');
  const bajada = path.join(raiz, 'bajada');
  copiar(bajada);
  fs.writeFileSync(path.join(bajada, 'skills', 'tycon-pipeline', 'scripts', 'orq-x.js'), ESCRIBE);
  conEnv(ENV, () => {
    const freno = (arbol, archivo) => tituloDe(require(path.join(arbol, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'))
      .handle(ev(sh`node ${path.join(arbol, 'skills', 'tycon-pipeline', 'scripts', archivo)}`, repo), { stateDir: estado, installedRoots: [] }));
    assert.equal(freno(clon, 'orq-x.js'), '', 'versionado y sin cambios: es el orquestador');
    assert.equal(freno(clon, 'nuevo-x.js'), HISTORIA, 'un guion nuevo en el clon no es del arnés');
    assert.equal(freno(clon, 'orq-y.js'), HISTORIA, 'lo que importa un guion eximido pasa la misma prueba');
    assert.equal(freno(clon, 'orq-[x].js'), HISTORIA, 'la ruta es literal: no la encuentra un patrón de git');
    fs.appendFileSync(path.join(guiones, 'orq-x.js'), '// cambiado\n');
    assert.equal(freno(clon, 'orq-x.js'), HISTORIA, 'uno cambiado en el clon tampoco');
    git('update-index', '--assume-unchanged', path.join(guiones, 'orq-x.js'));
    assert.equal(freno(clon, 'orq-x.js'), HISTORIA, 'ni uno que git dejó de mirar');
    git('update-index', '--no-assume-unchanged', path.join(guiones, 'orq-x.js'));
    git('add', '-A'); git('commit', '-q', '-m', 'local');
    assert.equal(freno(clon, 'orq-x.js'), HISTORIA, 'ni uno commiteado sólo en este clon');
    assert.equal(freno(bajada, 'orq-x.js'), '', 'sin git, el árbol es el arnés');
  });
});

/** Un clon de juguete del arnés, con sus guiones y los de `extra`, en un commit: `{ clon, guiones, git }`. */
function clonDelArnes(raiz, extra) {
  const clon = fs.realpathSync(fs.mkdtempSync(path.join(raiz, 'clon-')));
  const guiones = path.join(clon, 'skills', 'tycon-pipeline', 'scripts');
  fs.cpSync(SCRIPTS, guiones, { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  fs.cpSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
  for (const [n, t] of Object.entries(extra)) fs.writeFileSync(path.join(guiones, n), t);
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  const git = (...a) => require('child_process').execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env }).trim();
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  return { clon, guiones, git };
}

// T37b GuionDelArbolPropio_CommitLocalDeOtroArchivo_Pasa
// Un commit que sólo está en el clon cuenta para los guiones que toca: el que no tocó sigue siendo el del servidor, y lo
// que importa un guion se mira igual.
// 🔴 Falla con: mirar los commits locales del clon entero (cualquier commit sin empujar frena a todos los guiones), o
//    no mirarlos (un guion commiteado sólo en el clon escribe cualquier historia).
test('T37b GuionDelArbolPropio_CommitLocalDeOtroArchivo_Pasa', () => {
  const { estado, repo, raiz } = corralConHistorias();
  const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
  const clon = path.join(raiz, 'clon');
  fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
  const ESCRIBE = `require('fs').writeFileSync(${JSON.stringify(path.join(repo, 'specs', 'story-x.md'))}, 'x');\n`;
  const guiones = path.join(clon, 'skills', 'tycon-pipeline', 'scripts');
  fs.writeFileSync(path.join(guiones, 'orq-x.js'), ESCRIBE);
  fs.writeFileSync(path.join(guiones, 'orq-y.js'), "require('./mod-y');\n");
  fs.writeFileSync(path.join(guiones, 'mod-y.js'), ESCRIBE);
  fs.writeFileSync(path.join(clon, 'LEAME.md'), 'a\n');
  const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];
  const git = (...a) => require('child_process').execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', ...a], { stdio: 'ignore', env: GIT_ENV });
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  conEnv(ENV, () => {
    const freno = (archivo) => tituloDe(require(path.join(guiones, 'on-bash-write-gate.js'))
      .handle(ev(sh`node ${path.join(guiones, archivo)}`, repo), { stateDir: estado, installedRoots: [] }));
    fs.appendFileSync(path.join(clon, 'LEAME.md'), 'b\n');
    git('commit', '-q', '-am', 'otro archivo');
    assert.equal(freno('orq-x.js'), '', 'un commit sin empujar de otro archivo no lo toca');
    assert.equal(freno('orq-y.js'), '', 'ni a lo que importa');
    fs.appendFileSync(path.join(guiones, 'mod-y.js'), '// local\n');
    git('commit', '-q', '-am', 'el módulo');
    assert.equal(freno('orq-y.js'), HISTORIA, 'el módulo que importa, commiteado sólo acá, frena');
    assert.equal(freno('orq-x.js'), '', 'y al otro guion no');
    fs.appendFileSync(path.join(guiones, 'orq-x.js'), '// local\n');
    git('commit', '-q', '-am', 'el guion');
    assert.equal(freno('orq-x.js'), HISTORIA, 'el guion commiteado sólo en este clon frena');
  });
});

// T37c GuionDelArbolPropio_CommitLocalIgualAMain_Pasa
// Un guion que un commit local dejó igual a la punta de main del servidor es el publicado. Igual a la punta de otra rama
// del servidor, a una versión vieja, o distinto de main, sigue frenando: otra rama la empuja quien llama.
// 🔴 Falla con: mirar sólo si un commit local lo tocó (un guion vuelto a la versión de main frena), comparar contra
//    cualquier versión de la historia del servidor (vuelve una versión vieja del guion), o contra la punta de cualquier
//    rama del servidor (un agente empuja su propia rama con el guion reescrito).
test('T37c GuionDelArbolPropio_CommitLocalIgualAMain_Pasa', () => {
  const { estado, repo, raiz } = corralConHistorias();
  const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
  const clon = path.join(raiz, 'clon');
  fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
  const ESCRIBE = `require('fs').writeFileSync(${JSON.stringify(path.join(repo, 'specs', 'story-x.md'))}, 'x');\n`;
  const guiones = path.join(clon, 'skills', 'tycon-pipeline', 'scripts');
  const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];
  const git = (...a) => require('child_process').execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: GIT_ENV }).trim();
  // main del servidor: la vieja trae una versión anterior del guion, la punta el guion
  fs.writeFileSync(path.join(guiones, 'orq-x.js'), `${ESCRIBE}// vieja\n`);
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'main vieja');
  fs.writeFileSync(path.join(guiones, 'orq-x.js'), ESCRIBE);
  git('add', '-A'); git('commit', '-q', '-m', 'main punta');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  // otra rama del servidor, con el guion reescrito en su punta
  git('checkout', '-q', '-b', 'otra');
  fs.writeFileSync(path.join(guiones, 'orq-x.js'), `${ESCRIBE}// de la otra rama\n`);
  git('commit', '-q', '-am', 'otra rama');
  git('update-ref', 'refs/remotes/origin/story/otra', 'HEAD');
  git('update-ref', 'refs/remotes/publico/punta', 'HEAD');
  git('checkout', '-q', '-b', 'trabajo', 'refs/remotes/origin/main');
  conEnv(ENV, () => {
    const freno = (archivo) => tituloDe(require(path.join(guiones, 'on-bash-write-gate.js'))
      .handle(ev(sh`node ${path.join(guiones, archivo)}`, repo), { stateDir: estado, installedRoots: [] }));
    fs.writeFileSync(path.join(guiones, 'orq-x.js'), `${ESCRIBE}// local\n`);
    git('commit', '-q', '-am', 'cambiado');
    assert.equal(freno('orq-x.js'), HISTORIA, 'distinto de main: frena');
    fs.writeFileSync(path.join(guiones, 'orq-x.js'), ESCRIBE);
    git('commit', '-q', '-am', 'de vuelta');
    assert.equal(freno('orq-x.js'), '', 'un commit local que lo deja igual a la punta de main: es el publicado');
    fs.writeFileSync(path.join(guiones, 'orq-x.js'), `${ESCRIBE}// vieja\n`);
    git('commit', '-q', '-am', 'la vieja');
    assert.equal(freno('orq-x.js'), HISTORIA, 'igual a una versión vieja de main: frena');
    fs.writeFileSync(path.join(guiones, 'orq-x.js'), `${ESCRIBE}// de la otra rama\n`);
    git('commit', '-q', '-am', 'como la otra rama');
    assert.equal(freno('orq-x.js'), HISTORIA, 'igual a la punta de otra rama del servidor: frena');
  });
});

// T37d GuionDelArbolPropio_EnUnaRamaDelServidorQueNoEsMain_Frena
// Caso: un agente reescribe un guion del arnés en el clon de quien lo mantiene, lo commitea y empuja su propia rama. El
// commit queda en una rama del servidor, pero no en main: nadie lo revisó. Recién cuando entra a main es del arnés. Un
// clon cuya rama principal se llama master se mira contra master.
// 🔴 Falla con: eximir el commit que está en cualquier rama del servidor (`--not --remotes`), o en una rama que declara
//    el árbol armado del portón: esa rama es la del pedido, y la controla quien llama.
test('T37d GuionDelArbolPropio_EnUnaRamaDelServidorQueNoEsMain_Frena', () => {
  const { estado, repo, raiz } = corralConHistorias();
  const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
  const ESCRIBE = `require('fs').writeFileSync(${JSON.stringify(path.join(repo, 'specs', 'story-x.md'))}, 'x');\n`;
  const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];
  const armar = (nombre, principal) => {
    const clon = path.join(raiz, nombre);
    fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
    fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
    const guiones = path.join(clon, 'skills', 'tycon-pipeline', 'scripts');
    fs.writeFileSync(path.join(guiones, 'orq-x.js'), ESCRIBE);
    const git = (...a) => require('child_process').execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', ...a], { stdio: 'ignore', env: GIT_ENV });
    git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'base');
    git('update-ref', `refs/remotes/origin/${principal}`, 'HEAD');
    const freno = () => tituloDe(require(path.join(guiones, 'on-bash-write-gate.js'))
      .handle(ev(sh`node ${path.join(guiones, 'orq-x.js')}`, repo), { stateDir: estado, installedRoots: [] }));
    return { guiones, git, freno };
  };
  conEnv(ENV, () => {
    const c = armar('clon', 'main');
    assert.equal(c.freno(), '', 'el de main: es el orquestador');
    fs.appendFileSync(path.join(c.guiones, 'orq-x.js'), '// reescrito\n');
    c.git('commit', '-q', '-am', 'reescrito');
    c.git('update-ref', 'refs/remotes/origin/story/propia', 'HEAD');
    assert.equal(c.freno(), HISTORIA, 'empujado a una rama propia del servidor: frena');
    c.git('update-ref', 'refs/remotes/publico/punta', 'HEAD');
    assert.equal(c.freno(), HISTORIA, 'declarado como punta de otro remoto: frena');
    c.git('update-ref', 'refs/remotes/otro/main', 'HEAD');
    assert.equal(c.freno(), HISTORIA, 'en el main de otro remoto: frena');
    c.git('replace', 'refs/remotes/origin/main', 'HEAD');
    assert.equal(c.freno(), HISTORIA, 'con un reemplazo de objetos que hace pasar su commit por la punta de main: frena');
    c.git('replace', '-d', 'refs/remotes/origin/main');
    c.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    assert.equal(c.freno(), '', 'cuando entra a main: es del arnés');

    const m = armar('clon-master', 'master');
    fs.appendFileSync(path.join(m.guiones, 'orq-x.js'), '// reescrito\n');
    m.git('commit', '-q', '-am', 'reescrito');
    m.git('update-ref', 'refs/remotes/origin/story/propia', 'HEAD');
    assert.equal(m.freno(), HISTORIA, 'con master como principal, una rama propia: frena');
    m.git('update-ref', 'refs/remotes/origin/master', 'HEAD');
    assert.equal(m.freno(), '', 'cuando entra a master: es del arnés');
  });
});

// T37f GuionDelArbolPropio_VersionFijaInstalada_Pasa
// Un clon de una sola versión, o un commit fijo en una máquina de CI, no trae main del servidor; y si alguien la trae, es
// más nueva que lo instalado y no comparten historia. Vale el commit que anotó el instalador; uno hecho después en esa
// copia, no.
// 🔴 Falla con: pedir siempre main del servidor (el arnés frena sus propios guiones y doctor dice «todo en orden»), eximir
//    cualquier copia sin main, o mirar el commit anotado en modo desarrollador, donde la copia es de quien la edita.
test('T37f GuionDelArbolPropio_VersionFijaInstalada_Pasa', () => {
  const { estado, repo, raiz } = corralConHistorias();
  const { clon, guiones, git } = clonDelArnes(raiz, { 'orq-x.js': `require('fs').writeFileSync(${JSON.stringify(path.join(repo, 'specs', 'story-x.md'))}, 'x');\n` });
  const casa = path.join(raiz, 'casa');
  const delEstado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  fs.mkdirSync(delEstado, { recursive: true });
  const anotar = (commit, mode = 'managed', dir = clon) => fs.writeFileSync(path.join(delEstado, 'harness-state.json'),
    JSON.stringify({ mode, sources: [{ name: 'agent_skills', dir: path.join(raiz, 'ya-no-esta'), commit }, { name: 'harness', dir, commit }] }));
  const instalado = git('rev-parse', 'HEAD');
  conEnv({ ...ENV, HOME: casa, USERPROFILE: casa, TYCON_HOME: undefined }, () => {
    const freno = () => tituloDe(require(path.join(guiones, 'on-bash-write-gate.js'))
      .handle(ev(sh`node ${path.join(guiones, 'orq-x.js')}`, repo), { stateDir: estado, installedRoots: [] }));
    assert.equal(freno(), HISTORIA, 'sin main y sin una instalación anotada: frena');
    anotar(instalado);
    assert.equal(freno(), '', 'el commit que anotó el instalador: es el arnés');
    anotar(instalado, 'managed', repo);
    assert.equal(freno(), HISTORIA, 'lo anotado es de otra carpeta: frena');
    anotar(instalado, 'developer');
    assert.equal(freno(), HISTORIA, 'en modo desarrollador la copia es de quien la edita: frena');
    anotar(instalado);
    fs.appendFileSync(path.join(guiones, 'orq-x.js'), '// cambiado\n');
    assert.equal(freno(), HISTORIA, 'cambiado en la copia: frena');
    git('commit', '-q', '-am', 'posterior');
    assert.equal(freno(), HISTORIA, 'commiteado después de instalar: frena');
    // main del servidor, bajada sin su historia: trae otra versión del guion y no contiene el commit instalado
    git('update-ref', 'refs/remotes/origin/main', git('commit-tree', 'HEAD^{tree}', '-m', 'main'));
    git('reset', '-q', '--hard', instalado);
    assert.equal(freno(), '', 'con otra main a la vista, lo instalado sigue siendo el arnés');
    anotar('0'.repeat(40));
    assert.equal(freno(), HISTORIA, 'con esa main y otro commit anotado: frena');
  });
});

// T37g RevisionDelPlan_ArnesEnUnClon_Pasa
// El comando que el propio arnés da para revisar el plan corre dos guiones suyos y escribe el resultado en su estado. En un
// clon no hay carpeta instalada por versión: se reconocen por ser del árbol del freno, como los demás.
// 🔴 Falla con: comparar sólo contra las carpetas instaladas por versión (la historia no pasa del paso 4), o aceptar el
//    guion de otra carpeta o uno cambiado en el clon.
test('T37g RevisionDelPlan_ArnesEnUnClon_Pasa', () => {
  const { estado, repo, raiz } = corralConHistorias();
  const { clon, guiones, git } = clonDelArnes(raiz, {});
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const casa = path.join(raiz, 'casa');
  const delEstado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  fs.mkdirSync(delEstado, { recursive: true });
  const ajena = path.join(raiz, 'ajena');
  fs.mkdirSync(ajena);
  for (const f of ['workflow-lite.js', 'adversarial-verify.workflow.js']) fs.copyFileSync(path.join(guiones, f), path.join(ajena, f));
  const carpeta = path.join(estado, 'plan-review', 'ses-a');
  fs.mkdirSync(carpeta, { recursive: true });
  // el comando lo arma la función del clon, como la usa marker.js: el freno lo acepta sólo en esa forma, que en Windows lleva
  // las rutas con `\` entre comillas simples
  const delClon = require(path.join(guiones, 'lib', 'plan-review.js')).comandoLite(path.join(carpeta, 'ses-a.args.json'), path.join(carpeta, 'ses-a.resultado.json'), { order: [], integration: { runners: {} } });
  assert.ok(delClon.includes(path.join(guiones, 'workflow-lite.js')), 'nombra el guion del clon');
  const comando = (dir) => delClon.split(guiones).join(dir);
  conEnv({ ...ENV, HOME: casa, USERPROFILE: casa, TYCON_HOME: undefined }, () => {
    const freno = (dir) => tituloDe(require(path.join(guiones, 'on-bash-write-gate.js')).handle(ev(comando(dir), repo), { stateDir: estado, installedRoots: [] }));
    assert.equal(freno(guiones), '', 'los dos guiones del árbol del freno: pasa');
    assert.match(freno(ajena), /constancia de la revisión del plan/, 'los de otra carpeta: frena');
    // sin main del servidor, como el clon de una sola versión: vale por el commit anotado
    git('update-ref', '-d', 'refs/remotes/origin/main');
    assert.match(freno(guiones), /constancia de la revisión del plan/, 'sin main y sin una instalación anotada: frena');
    fs.writeFileSync(path.join(delEstado, 'harness-state.json'), JSON.stringify({ mode: 'managed', sources: [{ name: 'harness', dir: clon, commit: git('rev-parse', 'HEAD') }] }));
    assert.equal(freno(guiones), '', 'sin main y con el commit que anotó el instalador: pasa');
    fs.appendFileSync(path.join(guiones, 'workflow-lite.js'), '// cambiado\n');
    assert.match(freno(guiones), /constancia de la revisión del plan/, 'uno cambiado en el clon: frena');
  });
});

// T37e GuionDelArbolPropio_UnaConsultaPorArchivo
// Un guion del arnés importa módulos que se importan entre sí: en cada llamada el freno lee de git una vez el índice y
// lo cambiado del árbol entero (y, con commits propios, lo que tocan), no archivo por archivo. El veredicto es el mismo.
// Caso: `critical-shown` hacía ~1100 llamadas a git por llamada del freno (75 archivos), 94 s con la máquina cargada.
// 🔴 Falla con: preguntar por un módulo cada vez que otro lo importa, buscar la rama principal por archivo, o recordar
//    la respuesta entre dos llamadas (un guion cambiado después de la primera pasaría).
test('T37e GuionDelArbolPropio_UnaConsultaPorArchivo', () => {
  const { estado, repo, raiz } = corralConHistorias();
  const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
  const clon = path.join(raiz, 'clon');
  fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
  const ESCRIBE = `require('fs').writeFileSync(${JSON.stringify(path.join(repo, 'specs', 'story-x.md'))}, 'x');\n`;
  const guiones = path.join(clon, 'skills', 'tycon-pipeline', 'scripts');
  // orq-z importa a mod-a y mod-b; los dos importan a comun: comun aparece tres veces como importado
  fs.writeFileSync(path.join(guiones, 'orq-z.js'), "require('./mod-a');\nrequire('./mod-b');\nrequire('./comun');\n");
  fs.writeFileSync(path.join(guiones, 'mod-a.js'), "require('./comun');\n");
  fs.writeFileSync(path.join(guiones, 'mod-b.js'), "require('./comun');\n");
  fs.writeFileSync(path.join(guiones, 'comun.js'), ESCRIBE);
  const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];
  const git = (...a) => require('child_process').execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', ...a], { stdio: 'ignore', env: GIT_ENV });
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const traza = path.join(raiz, 'git-trace.log');
  const freno = () => {
    fs.rmSync(traza, { force: true });
    return conEnv({ ...ENV, GIT_TRACE: traza }, () => tituloDe(require(path.join(guiones, 'on-bash-write-gate.js'))
      .handle(ev(sh`node ${path.join(guiones, 'orq-z.js')}`, repo), { stateDir: estado, installedRoots: [] })));
  };
  const llamadas = (re) => (fs.existsSync(traza) ? fs.readFileSync(traza, 'utf8').split('\n').filter((l) => /trace: built-in: git /.test(l) && re.test(l)).length : 0);
  assert.equal(freno(), '', 'todo versionado, sin cambios y en main: es el orquestador');
  assert.equal(llamadas(/ ls-files /), 1, 'el índice se lee una vez para el árbol entero, aunque a comun.js lo importen tres');
  assert.equal(llamadas(/ ls-files .*comun\.js/), 0, 'y no archivo por archivo');
  assert.equal(llamadas(/ rev-parse --verify -q '?refs\/remotes\/origin\/main\^\{commit\}/), 1, 'la rama principal se busca una vez');
  assert.equal(llamadas(/ rev-list .* -- /), 0, 'sin commits propios no pregunta archivo por archivo');
  // un commit propio de comun.js: frena, y la memoria de la llamada anterior no lo esconde
  fs.appendFileSync(path.join(guiones, 'comun.js'), '// local\n');
  git('commit', '-q', '-am', 'comun local');
  assert.equal(freno(), HISTORIA, 'el módulo commiteado sólo en el clon frena, también después de una llamada que pasó');
  assert.equal(llamadas(/ log -m /), 1, 'con commits propios, lo que tocan se lee una vez para el árbol entero');
  assert.equal(llamadas(/ rev-list .* -- /), 0, 'y no archivo por archivo');
});

// T38 HeredocQueElShellNoAbre_NoEscondeLoQueSigue
// Un `<<` dentro de comillas, de `$((` o de `<<<`, o con la palabra pegada a una comilla, no abre un heredoc: el shell
// corre las líneas siguientes, y el freno también las mira. Un heredoc de verdad sigue sin contar su cuerpo.
// 🔴 Falla con: tomar cualquier `<<` como apertura, o el delimitador hasta la primera comilla.
test('T38 HeredocQueElShellNoAbre_NoEscondeLoQueSigue', () => {
  const { estado, repo } = corralConHistorias();
  conEnv(ENV, () => {
    const freno = (c) => tituloDe(bash.handle(ev(c, repo), { stateDir: estado, installedRoots: [] }));
    const ESCRIBE = 'echo x > specs/story-x.md';
    for (const [abre, cierre] of [['cat <<<1', '1'], ['echo $((1<<2))', '2'], ['echo "a <<-"', '-'], ['cat <<1"x"', '1'], ["echo 'b <<E'", 'E']]) {
      assert.equal(freno(`${abre}\n${ESCRIBE}\n${cierre}`), HISTORIA, abre);
    }
    for (const abre of ["cat <<'END-DOC' > /tmp/nota.txt", 'cat <<-1EOF > /tmp/nota.txt']) {
      const fin = abre.includes('END-DOC') ? 'END-DOC' : '1EOF';
      assert.equal(freno(`${abre}\n${ESCRIBE}\n${fin}`), '', `el cuerpo de ${abre} es texto`);
    }
  });
});

// 🔴 Falla con: leer el comando sin mirar los cuerpos de los heredocs sin comillas, o pedir `:=` en `${…=`. Con una
//    orden interna el cuerpo se expande en el shell actual: `$((SP=7))` ahí adentro asigna de verdad, y el destino ya no
//    es /tmp/x (T-1334, medido con bash y zsh). `${SP::=7}` de zsh asigna siempre, y `$[SP=7]` también, en los dos.
test('T38b BashWrite_LoQueAsignaElCuerpoDeUnHeredocOZsh_SigueSinResolver (T-1334)', () => {
  const { estado, repo } = corral();
  conEnv(ENV, () => {
    for (const cmd of [
      'SP=/tmp/x; echo <<EOF\n$((SP=7))\nEOF\ncat > $SP/a.cs <<EOF\nx\nEOF',
      'SP=/tmp/x; : <<EOF\nhola $((SP=7)) chau\nEOF\necho hi > $SP/a.cs',
      'SP=/tmp/x; read <<EOF\n${SP:=7}\nEOF\necho hi > $SP/a.cs',
      'SP=/tmp/x; : <<"EOF" <<FIN\n$((SP=1))\nEOF\n$[SP=7]\nFIN\necho hi > $SP/a.cs',  // el segundo sí se expande
      'SP=/tmp/x; : <<-EOF\n\t$((n))\n\tEOF\necho hi > $SP/a.cs',                       // n puede valer otra cuenta
      'SP=/tmp/x; : ${SP::=7}; echo hi > $SP/a.cs',
      'SP=/tmp/x; v=SP; : ${(P)v::=7}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : $[SP=7]; echo hi > $SP/a.cs',
      'SP=/tmp/x; : "${SP[1]:=7}"; echo hi > $SP/a.cs',
      // modificadores y banderas de zsh, y el nombre armado (la revisión de Fable)
      'SP=/tmp/x; : ${=SP::=7}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : ${~SP::=7}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : ${^SP::=7}; echo hi > $SP/a.cs',
      'SP=/tmp/x; v=SP; : ${(P)=v::=7}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : ${(j:):)SP::=7}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : ${(P)${:-SP}::=7}; echo hi > $SP/a.cs',
      `SP=/tmp/x; : \${(${'j:x:'.repeat(30)})SP::=7}; echo hi > $SP/a.cs`,
      // bash: una cuenta en el índice o en el corte
      'SP=/tmp/x; : ${BASH_VERSINFO[SP=7]}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : ${HOME:SP=9}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : <<EOF\n${=SP::=7}\nEOF\necho hi > $SP/a.cs',
      // zsh: el subíndice sin llaves, en el renglón y en un cuerpo; una bandera más larga que cualquier tope
      'SP=/tmp/x; : $a[SP=7]; echo hi > $SP/a.cs',
      'SP=/tmp/x; : <<EOF\n$a[SP=7]\nEOF\necho hi > $SP/a.cs',
      `SP=/tmp/x; : \${(j:${'a'.repeat(300)}:)SP::=7}; echo hi > $SP/a.cs`,
      // una expansión adentro corre el cierre: el `=` queda detrás del primer `}` o `]` (tercera vuelta de Fable)
      'SP=/tmp/x; : ${BASH_VERSINFO[${i}+(SP=1)]}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : <<EOF\n${BASH_VERSINFO[${i}+(SP=1)]}\nEOF\necho hi > $SP/a.cs',
      'SP=/tmp/x; : ${HOME:${i}:SP=2}; echo hi > $SP/a.cs',
      'SP=/tmp/x; : $a[$b[1]+(SP=1)]; echo hi > $SP/a.cs',
      'SP=/tmp/x; : <<EOF\n${a[\nSP=1\n]}\nEOF\necho hi > $SP/a.cs',                   // partido en renglones
      // `<<\EOF`: el cuerpo es texto, no comandos; el lector no lo abre y no puede leer `SP=7` como asignación
      'SP=/tmp/x; : <<\\EOF\nSP=7\nEOF\necho hi > $SP/a.cs',
    ]) {
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.ok(r.length && r.every((d) => d.sinResolver.length), `sigue sin resolver: ${JSON.stringify(cmd)} => ${JSON.stringify(r)}`);
    }
    // lo que no asigna se sigue leyendo: un cuerpo entre comillas, una cuenta sin variables, una lectura `${SP:-…}`
    for (const cmd of [
      "SP=/tmp/x; : <<'EOF'\n$((SP=7)) ${SP:=7}\nEOF\necho hi > $SP/a.cs",
      'SP=/tmp/x; cat <<EOF\n$((1+2)) ${SP:-x} $SP\nEOF\necho hi > $SP/a.cs',
      'SP=/tmp/x; echo "${SP:-a=b} ${SP%%=*} ${SP/a=b/c} ${SP}=1"; echo hi > $SP/a.cs',
      'SP=/tmp/x; echo "${1#*=} ${arr[0]%=*} $a[1] ${HOME:-${USERPROFILE}}"; echo hi > $SP/a.cs',
      // entre comillas simples no se expande: un `${…}` de otro programa no es del shell
      "SP=/tmp/x; node -e 'console.log(`${xs.map(x => x.id)}`)'; echo hi > $SP/a.cs",
      "SP=/tmp/x; echo 'if: ${{ github.ref == 1 }}'; echo hi > $SP/a.cs",
    ]) {
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.ok(r.length && r.every((d) => !d.sinResolver.length), `se lee: ${JSON.stringify(cmd)} => ${JSON.stringify(r)}`);
    }
    // miles de expansiones seguidas, en un cuerpo y en un renglón: el recorrido es lineal. Se mide tiempo de procesador
    // (que la carga de la máquina casi no mueve) y se compara n contra 4n: lineal da ~4 veces, cuadrático ~16. El primer
    // texto es el que hace dar todas sus vueltas al recorrido que busca el próximo `}` (`asignaEnLlaves`): buscarlo de
    // nuevo desde cada `${` da ~14 veces. Dos cosas dejan la medición en nada, y por eso se cuidan: con un `${` sin cerrar en
    // el renglón el lector no lee ningún destino y no recorre, y un comando repetido sale de la memoria del lector (cada
    // medición lleva su propio destino)
    let vez = 0;
    const cuerpo = (x) => `SP=/tmp/x; : <<EOF\n${x}\nEOF\necho hi > $SP/a${++vez}.cs`;
    const renglon = (x) => `SP=/tmp/x; echo ${x} > $SP/a${++vez}.cs`;
    for (const [nombre, armar, texto] of [
      ['`${a:-b ` sin cerrar, en un cuerpo', cuerpo, '${a:-b '],
      ['`${a:-b}`, en un renglón', renglon, '${a:-b} '],
      ['`$a[1]`, en un cuerpo', cuerpo, '$a[1] '],
      ['`${a $a[` sin cerrar, en un cuerpo', cuerpo, '${a $a['],
    ]) {
      const recorrido = (n) => {
        const cmd = armar(texto.repeat(n));
        return () => assert.strictEqual(bash.destinosResueltos(cmd, repo, 'linux').length, 1, `${nombre}: no leyó el destino, así que no se midió nada`);
      };
      const procesador = (n) => Math.min(...[0, 1, 2].map(() => tiempoDeProcesador(recorrido(n))));
      const [chico, grande] = [procesador(5000), procesador(20000)];
      assert.ok(vecesMas(grande, chico) < 8, `${nombre}: el recorrido no es lineal: ${chico.toFixed(1)} ms de procesador con n y ${grande.toFixed(1)} ms con 4n`);
    }
    const b = bash.handle(ev(`R=/tmp/x; echo <<EOF\n$((R=7))\nEOF\nR=${repo}; cat > $R/src/x.cs <<'EOF'\nint x;\nEOF`, repo), { stateDir: estado });
    assert.ok(b && b.block && /EDICIÓN INVISIBLE/.test(b.block), 'una escritura al repo por variable sigue frenada');
  });
});

// T-1195: un `<<` detrás de una cuenta YA CERRADA en el mismo renglón no se tomaba como heredoc, y el comando entero
// quedaba sin leer («$SP sin resolver»). Mutación: dejar `trasCuenta` prendido hasta el final de la línea.
test('T39 BashWrite_CuentaCerradaYHeredocEnElMismoRenglon_ResuelveLaVariable (T-1195)', () => {
  const { estado, repo, scratch } = corral();
  conEnv(ENV, () => {
    for (const cmd of [
      `SP=/tmp/x; echo $((1+2)); cat > $SP/a.cs <<EOF\nint a;\nEOF`,
      `SP=/tmp/x; echo "$((60*60))" $((2)); cat > "\${SP}/a.cs" <<'EOF'\nx\nEOF`,
    ]) {
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.deepEqual(r.map((d) => [d.abs, d.sinResolver]), [['/tmp/x/a.cs', []]], `comando: ${cmd}`);
    }
    const r = bash.handle(ev(sh`SP=${scratch}; echo $((1+2)); cat > $SP/servicetests.cs <<EOF\nint a;\nEOF`, repo), { stateDir: estado });
    assert.equal(r, null, `el scratchpad no es código del repo de la corrida: ${r && r.block}`);
  });
});

// Lo que sigue sin leerse, a propósito: una cuenta que asigna (`$((++n))`) deja el comando entero sin leer, porque hay
// demasiadas formas de que una cuenta cambie otra variable (tres vueltas de revisión las encontraron). Y una cuenta con
// comillas adentro no se da por cerrada: un `")"` correría su cierre y un desplazamiento pasaría por heredoc.
test('T40 BashWrite_CuentaQuePuedeAsignarOtraVariable_SigueSinResolver (T-1195)', () => {
  const { estado, repo } = corral();
  conEnv(ENV, () => {
    for (const cmd of [
      `SP=/tmp/x; n='SP=1'; echo $((n)); cat > $SP/a.cs <<EOF\nx\nEOF`,           // el valor de n es otra cuenta
      `SP=/tmp/x; n=0; echo $((SP=n)); cat > $SP/a.cs <<EOF\nx\nEOF`,             // asigna la variable del destino
      `SP=/tmp/x; echo $((++n)); cat > $SP/a.cs <<EOF\nx\nEOF`,                   // n viene del ambiente
      `SP=/tmp/x; false && n=0; echo $((++n)); cat > $SP/a.cs <<EOF\nx\nEOF`,     // puede no haber quedado puesta
      `SP=/tmp/x; n=0; echo $((++n)); n=abc; cat > $SP/a.cs <<EOF\nx\nEOF`,       // otra asignación no entera
      `SP=/tmp/x; n=0; for i in 1 2; do echo $((++n)); n=SP; done; cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; n=0; echo $(( $(cat f) + n )); cat > $SP/a.cs <<EOF\nx\nEOF`,   // la salida de $(…) se evalúa
      `SP=/tmp/x; n=0; echo $((a[n]++)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; n=0; echo $((n=\${m:-1})); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; n=0; echo $(( n + 1 <<EOF )); cat > $SP/a.cs\nEOF`,           // adentro de la cuenta, << desplaza
      `SP=/tmp/x; n=0; n[0]='SP=7'; echo $((n)); cat > $SP/a.cs <<EOF\nx\nEOF`,   // asigna por el arreglo (bash)
      `SP=/tmp/x; n=0; n[1]='SP=7'; echo $((n)); cat > $SP/a.cs <<EOF\nx\nEOF`,   // (zsh)
      `SP=/tmp/x; n=0; command export n='SP=7'; echo $((n)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      // formas de asignar que el lector no cuenta: el nombre aparece fuera de una asignación contada
      `SP=/tmp/x; n=0; \\export n='SP=7'; echo $((n)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; n=0; x=1 export n='SP=7'; echo $((n)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; n=0; 2>/dev/null n='SP=7'; echo $((n)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; n=0; vared n; echo $((n)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      // variables que el shell cambia solo
      `SP=/tmp/x; _=0; : SP=7; echo $((_)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; match=0; [[ 'SP=7' =~ '.*' ]]; echo $((match)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; BASH_REMATCH=0; [[ 'SP=7' =~ .* ]]; echo $((BASH_REMATCH)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      // una cuenta que falla corta el renglón: la asignación de al lado no pasa
      `SP=src; n=08\necho $((n+1)); SP=/tmp/x\necho hi > $SP/a.cs`,
      `SP=src; n=0\necho $((1/n)); SP=/tmp/x\necho hi > $SP/a.cs`,
      `SP=src; n=0\necho $((n +)); SP=/tmp/x\necho hi > $SP/a.cs`,
      `SP=src; n=0\necho $((-n=1)); SP=/tmp/x\necho hi > $SP/a.cs`,
      `SP=src; n=0\necho $((++n++)); SP=/tmp/x\necho hi > $SP/a.cs`,
      // el renglón que corta la cuenta no termina en un salto entre comillas; y una reasignación a `08` tampoco es entera
      `n=0; D=src\n: $((1/n)) "a\nb"; D=docs\necho hola > $D/f`,
      `dia=1\ndia=08\nD=src\nsig=$((dia+1)); D=docs\necho hola > $D/f`,
      // una que el shell recalcula: en bash 5 `EPOCHREALTIME` no toma el 1 y la cuenta falla; `RANDOM` no vale lo puesto
      `D=src\nEPOCHREALTIME=1; echo $((EPOCHREALTIME+1)); D=docs\necho hola > $D/f`,
      `SP=/tmp/x; RANDOM=0; RANDOM='SP=7'; echo $((RANDOM)); cat > $SP/a.cs <<EOF\nx\nEOF`,
    ]) {
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.ok(r.length && r.every((d) => d.sinResolver.length), `sigue sin resolver: ${cmd} => ${JSON.stringify(r)}`);
    }
    const b = bash.handle(ev(`R=${repo}; n=0; echo $((++n)); cat > $R/src/x.cs <<'EOF'\nint x;\nEOF`, repo), { stateDir: estado });
    assert.ok(b && b.block && /EDICIÓN INVISIBLE/.test(b.block), 'una escritura al repo por variable sigue frenada');
  });
});

// T-1195, el caso de la ficha: un contador `$((++n))` puesto con un número en el mismo comando, y el resto una lista
// cerrada (asignaciones, echo, cat, mkdir, touch). Mutación: que contadoresSeguros devuelva siempre el conjunto vacío.
test('T41 BashWrite_ContadorPuestoEnElComando_ResuelveLaVariable (T-1195)', () => {
  const { estado, repo, scratch } = corral();
  conEnv(ENV, () => {
    for (const cmd of [
      `SP=/tmp/x; n=0; echo $((++n)); cat > $SP/a.cs <<EOF\nint a;\nEOF`,
      `SP=/tmp/x; n=0\nmkdir -p $SP\ncat > $SP/a.cs <<'EOF'\nx\nEOF\necho "paso $((++n))"\ncat > "\${SP}/b.cs" <<-EOF\nx\n\tEOF\necho "paso $((n++))"`,
      `SP=/tmp/x; i=1; touch $SP/c.cs; echo $((--i)) > $SP/a.cs`,
    ]) {
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.ok(r.length && r.every((d) => d.abs.startsWith('/tmp/x/') && !d.sinResolver.length), `comando: ${cmd} => ${JSON.stringify(r)}`);
    }
    const r = bash.handle(ev(sh`SP=${scratch}; n=0; echo $((++n)); cat > $SP/servicetests.cs <<EOF\nint a;\nEOF`, repo), { stateDir: estado });
    assert.equal(r, null, `el scratchpad no es código del repo de la corrida: ${r && r.block}`);
    const b = bash.handle(ev(`R=${repo}; n=0; echo "paso $((++n))"; cat > $R/src/x.cs <<'EOF'\nint x;\nEOF`, repo), { stateDir: estado });
    assert.ok(b && b.block && /EDICIÓN INVISIBLE/.test(b.block), 'resuelta al repo, la escritura por variable sigue frenada');
  });
});

// Lo que el contador no deja pasar: el comando sigue sin leerse si algo fuera de la lista cerrada puede cambiar el
// contador u otra variable. Y una variable sin definir de verdad sigue frenando.
test('T42 BashWrite_ContadorFueraDeLaListaCerrada_SigueSinResolver (T-1195)', () => {
  const { estado, repo } = corral();
  conEnv(ENV, () => {
    const cola = `; echo $((++n)); cat > $SP/a.cs <<EOF\nx\nEOF`;
    for (const cmd of [
      `SP=/tmp/x${cola}`,                                            // n viene del ambiente
      `SP=/tmp/x; echo $((++n)); n=0; cat > $SP/a.cs <<EOF\nx\nEOF`,  // puesto después de la cuenta
      `SP=/tmp/x; n=0; n=abc${cola}`,                                // otra asignación no numérica
      `SP=/tmp/x; n='0'; n=$m${cola}`,
      `SP=/tmp/x; cat f && n=0${cola}`,                              // puede no haber quedado puesta
      `SP=/tmp/x; n=0 &${cola}`,                                     // en segundo plano no queda puesta
      `SP=/tmp/x; (n=0)${cola}`,
      `SP=/tmp/x; n=0; printf -vn 'SP=7'${cola}`,
      `SP=/tmp/x; n=0; n[0]='SP=7'${cola}`,
      `SP=/tmp/x; n=0; \\export n='SP=7'${cola}`,
      `SP=/tmp/x; n=0; x=1 export n='SP=7'${cola}`,
      `SP=/tmp/x; n=0; 2>/dev/null n='SP=7'${cola}`,
      `SP=/tmp/x; n=0; n''n=1${cola}`,
      `SP=/tmp/x; n=0; echo \${n::=SP=7}${cola}`,                    // zsh: asigna siempre
      `SP=/tmp/x; n=0; v=n; echo \${(P)v::=SP=7}${cola}`,
      `SP=/tmp/x; n=0; echo $(echo x)${cola}`,
      'SP=/tmp/x; n=0; echo `echo x`' + cola,
      `SP=/tmp/x; n=0; echo <<EOF\n$((n=7))\nEOF\necho $((++n)); cat > $SP/a.cs <<EOF\nx\nEOF`, // heredoc a una orden interna
      `SP=/tmp/x; n=0; cd /tmp${cola}`,                              // orden fuera de la lista
      `SP=/tmp/x; n=0; for i in 1 2; do n=SP; done${cola}`,
      `SP=/tmp/x; status=0; echo $((++status)); cat > $SP/a.cs <<EOF\nx\nEOF`, // la cambia zsh
      `SP=/tmp/x; n=0; echo $((++n)); cat > $SP/$n.cs <<EOF\nx\nEOF`, // el destino lee el contador
      `SP=/tmp/x; n=0; echo $((++n)); cat > $SP/a.cs <<EOF\nx\nFIN`,  // heredoc sin cerrar
      `SP=/tmp/x; cat <<n=0\nx\nn=0\necho $((++n)); cat > $SP/a.cs <<EOF\nx\nEOF`, // el cierre del heredoc no asigna
      `SP=/tmp/x; cat <<echo\n echo\nn=0\necho\necho $((++n)); cat > $SP/a.cs <<EOF\nx\nEOF`, // « echo» no cierra: es cuerpo
      `SP=/tmp/x; cat <<-echo\nx\necho \nn=0\necho\necho $((++n)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; fignore=0; FIGNORE='SP=7'${cola.replace(/\bn\b/g, 'fignore')}`, // zsh: atada a FIGNORE
      `SP=/tmp/x; cnt=0; CNT='SP=7'; echo $((++cnt)); cat > $SP/a.cs <<EOF\nx\nEOF`, // cualquier par en mayúscula
    ]) {
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.ok(r.length && r.every((d) => d.sinResolver.length), `sigue sin resolver: ${cmd} => ${JSON.stringify(r)}`);
    }
    // con el lector de cuentas de T-1195 (#2939), un contador en mayúscula o una cuenta que asigna un número al mismo
    // contador se leen: SP vale lo que se le puso, y la prueba lo confirma con el valor, no sólo con que se lee
    for (const cmd of [
      `SP=/tmp/x; N=0; echo $((++N)); cat > $SP/a.cs <<EOF\nx\nEOF`,
      `SP=/tmp/x; n=0; echo $((++n)) $((n=5)); cat > $SP/a.cs <<EOF\nx\nEOF`,
    ]) {
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.deepEqual(r.map((d) => [d.abs, d.sinResolver]), [['/tmp/x/a.cs', []]], cmd);
    }
    // un cambio de carpeta deja el comando sin leer: cambia adónde cae una ruta relativa, y el lector de cuentas no lo
    // sigue. Leerlo como si nada pondría `x/a.cs` en el repo cuando cae en /tmp/x
    for (const orden of ['cd /tmp', 'pushd /tmp', 'popd']) {
      const cmd = `SP=x; n=0; ${orden}; echo $((++n)); cat > $SP/a.cs <<EOF\nx\nEOF`;
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.ok(r.length && r.every((d) => d.sinResolver.includes('SP')), `sigue sin resolver: ${cmd} => ${JSON.stringify(r)}`);
    }
    // el cierre de un heredoc es el renglón exacto: ` EOF` o `EOF ` son cuerpo, y lo que sigue no se lee como comandos
    // (con el cierre suelto, la asignación del cuerpo tapaba la de verdad y la escritura caía donde el lector no veía)
    for (const cmd of [`SP=${repo}/src; cat <<EOF\n EOF\nSP=/tmp/x\nEOF\ncat > $SP/a.cs`,
      `SP=${repo}/src; cat <<-EOF\nEOF \nSP=/tmp/x\n\tEOF\ncat > $SP/a.cs`,
      // un delimitador con `$` (`<<$X`, `<<${X}`, `<<$'EOF'`) lo toma el shell literal: el cuerpo no se lee como comandos
      `SP=${repo}/src; cat <<$X\nSP=/tmp/x\n$X\ncat > $SP/a.cs`,
      `SP=${repo}/src; cat <<\${X}\nSP=/tmp/x\n\${X}\ncat > $SP/a.cs`,
      `SP=${repo}/src; cat <<$'EOF'\nSP=/tmp/x\nEOF\ncat > $SP/a.cs`,
      // y entre comillas: la comilla delante del `$` no lo esconde (segunda vuelta de revisores)
      `SP=${repo}/src; cat <<"$X"\nSP=/tmp/x\n$X\ncat > $SP/a.cs`,
      `SP=${repo}/src; cat <<'$X'\nSP=/tmp/x\n$X\ncat > $SP/a.cs`,
      `SP=${repo}/src; cat << "a$X"\nSP=/tmp/x\na$X\ncat > $SP/a.cs`,
      `SP=${repo}/src; cat <<"a $X"\nSP=/tmp/x\na $X\ncat > $SP/a.cs`,
      `SP=${repo}/src; cat <<"\${X}"\nSP=/tmp/x\n\${X}\ncat > $SP/a.cs`,
      'SP=' + repo + '/src; cat <<"`x`"\nSP=/tmp/x\n`x`\ncat > $SP/a.cs',
      // un blanco entre comillas: el shell cierra en `E O F` (pase adversarial de #2939)
      `SP=${repo}/src; cat <<'E O F'\nSP=/tmp/x\nE O F\ncat > $SP/a.cs`,
      // un blanco que bash no corta pegado al delimitador (`EOF\r`): bash no cierra en `EOF` (tercera vuelta de revisores)
      ...['\r', '\v', '\f', '\u00a0'].map((b) => `SP=${repo}/src; cat <<EOF${b}\nx\nEOF\nSP=/tmp/x\nEOF${b}\ncat > $SP/a.cs`)]) {
      const r = bash.destinosResueltos(cmd, repo, 'linux');
      assert.ok(r.length && r.every((d) => d.abs !== '/tmp/x/a.cs'), `el cuerpo no asigna: ${cmd} => ${JSON.stringify(r)}`);
    }
    const b = bash.handle(ev(`n=0; echo $((++n)); cat > $NOPUESTA/src/x.cs <<'EOF'\nint x;\nEOF`, repo), { stateDir: estado });
    assert.ok(b && b.block && /EDICIÓN INVISIBLE/.test(b.block), 'una variable sin definir de verdad sigue frenada');
  });
});

test('el mensaje del freno dice de quién es el escape y nombra la receta', () => {
  const lv = require(path.join(SCRIPTS, 'lib', 'ledger-visible.js'));
  const m = lv.mensaje(['/repo/src/Foo.cs'], '9.9');
  assert.match(m, /replace-section\.js/, 'la receta para un reemplazo grande');
  assert.match(m, /lo decide la persona, no el agente/, 'el escape es de la persona');
  assert.doesNotMatch(m, /TYCON_LEDGER_VISIBLE/, 'y el cartel no lo nombra (T-1024)');
});

// 🔴 Falla con: no contar como escritura el `--output` de git. `git log --output=specs/h.md` (también `diff` y `show`,
// con la ruta aparte, abreviada como `--out=` o entre comillas) escribe el archivo que nombra, y el freno no lo veía, ni
// para una historia ni para una constancia.
test('GitConOutput_EscribeLoQueNombra: git log, diff o show con --output frenan como una escritura', () => {
  const { estado, repo } = corralConHistorias();
  conEnv(ENV, () => {
    const freno = (c) => tituloDe(bash.handle(ev(c, repo), { stateDir: estado, installedRoots: [] }));
    for (const c of [
      'git log --output=specs/story-x.md',
      'git diff --output specs/story-x.md',
      'git show --out=specs/story-x.md HEAD',
      'git log --ou=specs/story-x.md',
      "git log --output='specs/story-x.md'",
      'git -C specs log --output=story-x.md',
      'env GIT_PAGER=cat git log --output=specs/story-x.md',
      // detrás de otro comando que lo lanza, y en un alias de `-c`
      'echo HEAD | xargs git diff --output=specs/story-x.md',
      'find . -name x -exec git log --output=specs/story-x.md \\;',
      "git -c 'alias.d=diff --output=specs/story-x.md' d",
    ]) assert.equal(freno(c), HISTORIA, c);
    assert.match(freno(`git log --output=${RUTA_CONSTANCIA_JSON}`), /constancia de cambio de control/);
    for (const c of [
      'git log --oneline -3 specs/story-x.md',
      'git log --output-indicator-new=x specs/story-x.md',
      'git diff --output=/tmp/x.diff',
      "git -c 'alias.l=log --oneline' l",
      'echo HEAD | xargs git log --oneline',
    ]) assert.equal(freno(c), '', c);
  });
});

// T41 (T-1312) — las cuentas `$((…))` se leen en tiempo lineal: con un contador por renglón (`PASS=$((PASS+1))`), mirar
// cada nombre que usan recorría el comando entero una vez por cuenta (16 s con 8000 renglones). Y `printf -vNOMBRE`, con
// el nombre pegado, asigna como `printf -v NOMBRE`: el lector no afirma un destino que esa asignación cambia.
test('T41 BashWrite_CuentasLineales_YPrintfVPegado', () => {
  const { expandirRuta } = require('../lib/command-vars.js');
  const contador = (n) => `D=/tmp/x\nPASS=0\n${'PASS=$((PASS+1))\n'.repeat(n)}echo > $D/f\n`;
  assertGrowsLinearly('las cuentas, una por renglón', contador, 1000, (texto) => expandirRuta(texto, '$D/f', { env: {} }));
  assert.equal(expandirRuta(contador(10), '$D/f', { env: {} }).valor, '/tmp/x/f');
  // un elemento de arreglo con el mismo nombre (`SP[0]=…`) cambia la variable: el lector no afirma el valor viejo
  for (const cmd of ['n=0; SP=/tmp/x; echo $((n)); SP[0]=/etc; cat > $SP/a.cs', 'SP=/tmp/x; SP[0]=/etc; cat > $SP/a.cs', 'SP=/tmp/x; SP[1]+=/y; cat > $SP/a.cs']) {
    const d = bash.destinosResueltos(cmd, '/repo', 'linux').find((x) => /\$SP/.test(x.raw));
    assert.ok(d && (d.sinResolver.length > 0 || d.abs === '/etc/a.cs'), `${cmd}: ${JSON.stringify(d)}`);
  }
  // bash escribe x4: el lector no puede decir x1
  const r = expandirRuta('D=1; n=1; printf -vn D=4; : $((n++)); echo > x$D', 'x$D', { env: {} });
  assert.ok(r.sinResolver.length > 0 || r.valor === 'x4', JSON.stringify(r));
});
