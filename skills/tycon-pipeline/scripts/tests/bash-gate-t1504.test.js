#!/usr/bin/env node
'use strict';
/**
 * bash-gate-t1504.test.js — los seis frenos de más del freno de escrituras que halló el corpus de comandos reales.
 *
 * QUÉ CUIDA: que el lector de variables no dé por perdidas todas las variables de un comando por algo que no asigna
 * nada en el shell. Eran dos formas:
 *   · un `printf` con un `$` sólo en el destino de su redirección (`printf '%s\n' x >> $C/notas.md`): la regla del
 *     `printf -v` armado (T-1359) miraba la sentencia entera, y el destino de una redirección no es un argumento;
 *   · un `NOMBRE[…]=` adentro de unas comillas (`python3 -c "d['k']='v'"`): no es una asignación de arreglo del shell.
 * Con las variables perdidas, el freno frenaba por lo que no sabía: una historia de otra carpeta (las palabras del texto
 * del `printf` leídas como carpetas), un guion «que no se puede leer entero» (la variable cambiada por un comodín sobre
 * una carpeta con más de 200 carpetas) o «el estado del pipeline» (un destino sin resolver).
 *
 * Y lo que no afloja: las formas que sí asignan (`printf $P D`, `printf > f -vD`, `D[0]=…` afuera de las comillas,
 * `eval "D[0]=…"`, `declare "D[0]=…"`) siguen dejando la variable en «no sé».
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-gate-t1504.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { expandirRuta } = require(path.join(SCRIPTS, 'lib', 'command-vars.js'));
const { tiempoDeProcesador, vecesMas } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'time-budget.js'));

const ARNES = path.join(SCRIPTS, '..', '..', '..');
// sin un guion delante de la parte al azar: un `-v…` detrás de un `printf` deja el comando sin leer, del lado seguro
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p.replace(/-$/, '_'))));
// una ruta como la escribe Git Bash (`/c/Users/…`): en Windows, `C:\Users\…` sin comillas pierde las barras en el
// shell y el freno lee otra carpeta (T-1550); en Mac y Linux queda igual
const enBash = (p) => (process.platform === 'win32' ? p.replace(/^([A-Za-z]):/, (_, u) => `/${u.toLowerCase()}`).replace(/\\/g, '/') : p);

/** El freno sobre un comando, desde `cwd`, con el estado del arnés en una carpeta de juguete. */
function freno(command, cwd, state = path.join(tmp('t1504-casa-'), '.tycon', 'state'), installedRoots = []) {
  fs.mkdirSync(state, { recursive: true });
  const r = bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'sesion-t1504', cwd, tool_input: { command } },
    { stateDir: state, installedRoots });
  return r && r.block ? r.block : '';
}

/** Un repo con historias en una copia de trabajo de adentro, como el de mantenimiento con sus worktrees. */
function repoConHistorias() {
  const repo = tmp('t1504-repo-');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  const specs = path.join(repo, '.claude', 'worktrees', 'otra', 'specs');
  fs.mkdirSync(specs, { recursive: true });
  fs.writeFileSync(path.join(specs, 'story-1.1-algo.md'), '---\nstory: "1.1"\nstatus: done\n---\n# Historia 1.1\n');
  fs.mkdirSync(path.join(repo, 'specs'));
  fs.writeFileSync(path.join(repo, 'specs', 'story-2.1-otra.md'), '---\nstory: "2.1"\nstatus: in-progress\n---\n# Historia 2.1\n');
  return repo;
}

/** Una carpeta con más de 200 carpetas adentro: un comodín sobre ella pasa el tope y cuenta como «no se pudo leer». */
function carpetaLlena() {
  const d = tmp('t1504-llena-');
  for (let i = 0; i < 210; i++) fs.mkdirSync(path.join(d, `c${i}`));
  return d;
}

// 🔴 Falla con («historia escrita por consola»): `C=<carpeta>; sed -i … $C/firma.txt; printf … >> $C/notas.md`
// frenaba nombrando historias de otra carpeta de trabajo: el `$C` del destino del printf dejaba el comando sin leer y
// las palabras del texto (un «.» suelto) se tomaban por carpetas que el editor recorre.
test('T1 FirmaConSedYNotaConPrintf_NoNombraHistoriasAjenas — las tres formas del corpus pasan', () => {
  const repo = repoConHistorias();
  const coord = tmp('t1504-coord-');
  fs.writeFileSync(path.join(coord, 'firma-a.txt'), 'expect aaaa\n');
  fs.writeFileSync(path.join(coord, 'firma-b.txt'), 'expect bbbb\n');
  const comandos = [
    `C=${coord}; sed -i.bak 's/aaaa/cccc/' $C/firma-a.txt; sed -i.bak 's/bbbb/dddd/' $C/firma-b.txt; grep -c cccc $C/firma-a.txt; grep -c dddd $C/firma-b.txt; printf '%s\\n' '- 30/11 (MB-a5): arreglado y empujado (en borrador): sigue como crítico. Firmas nuevas: #2060/#2111 (archivos actualizados).' >> $C/resultado.md`,
    `C=${coord}; sed -i.bak 's/cccc/eeee/' $C/firma-a.txt; grep -c eeee $C/firma-a.txt; printf '%s\\n' '- 30/11 (MB-a5): ajustes empujados (sigue en borrador): el vencimiento avisa. Hash nuevo eeee (firma-a actualizado).' >> $C/resultado.md`,
    `C=${coord}; sed -i.bak 's/dddd/ffff/' $C/firma-b.txt; grep -c ffff $C/firma-b.txt; printf '%s\\n' "- 1/12 $(date +%H:%M) (MB-a5): arreglos empujados: sin leer los repos dice «no medido». Hash nuevo ffff." >> $C/resultado.md`,
  ];
  for (const c of comandos) assert.equal(freno(c, repo), '', c.slice(0, 80));
});

// 🔴 Falla con («guion que no se puede leer entero»): `L=$(mktemp -d …)` y un guion escrito con `printf … >
// $L/p.js` que después corre `node $L/p.js`: el `$L` del destino del printf dejaba el comando sin leer, la variable se
// cambiaba por un comodín sobre la carpeta (más de 200 carpetas) y el freno lo daba por ilegible.
test('T2 GuionEscritoConPrintfEnCarpetaTemporal_SeLee — `node $L/p.js` detrás de `L=$(mktemp -d …)` pasa', () => {
  const llena = carpetaLlena();
  // casa-de-prueba: el HOME= es texto del comando que el freno juzga; no se ejecuta
  const c = `cd ${enBash(llena)} && L=$(mktemp -d ${enBash(llena)}/probe.XXXXXX) && mkdir -p $L/casa && printf '%s\\n' "const r={a:1};" "console.log(JSON.stringify(r));" > $L/p.js && HOME=$L/casa node $L/p.js; echo $L; find $L/casa -type f`;
  assert.equal(freno(c, llena), '');
});

/** El comando de T3: una copia con su guion, un laboratorio y la carpeta llena, todo adentro de `dentro`. */
function guionDeUnaCopia(dentro) {
  const sub = (p) => fs.realpathSync(fs.mkdtempSync(path.join(dentro, p)));
  const llena = sub('t1504-llena_');
  for (let i = 0; i < 210; i++) fs.mkdirSync(path.join(llena, `c${i}`));
  const copia = sub('t1504-copia_');
  fs.mkdirSync(path.join(copia, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(copia, 'scripts', 'lib', 'reglas.js'), "console.log(process.argv.slice(2).join(' '));\n");
  const lab = sub('t1504-lab_');
  const c = [`F=${copia}; B=${lab}/repo; cd ${llena}`, 'mkdir -p $B/perfil2',
    `printf '%s\\n' '{"version":1,"public":{"platform":"github","org":"acme","repo":"h"}}' > $B/perfil2/team-repos.json`,
    // casa-de-prueba: el HOME= es texto del comando que el freno juzga; no se ejecuta
    `HOME=${lab}/casa node $F/scripts/lib/reglas.js convert --tree $B/perfil2 --repo $B/proj >/dev/null; echo "exit $?"`].join('\n');
  return { c, llena };
}

// 🔴 Falla con («guion que no se puede leer entero»): `F=<copia>; B=<laboratorio>; cd <carpeta>` y un
// `printf … > $B/perfil/x.json` antes de `node $F/scripts/lib/x.js`: el `$B` del destino dejaba `$F` sin leer.
test('T3 GuionDeUnaCopiaConPrintfAlLaboratorio_SeLee — `node $F/scripts/lib/x.js` con `F` escrita pasa', () => {
  const { c, llena } = guionDeUnaCopia(tmp('t1504-t3_'));
  assert.equal(freno(c, llena), '');
});

// 🔴 Falla con («guion que no se puede leer entero», T-1815): el mismo comando de T3 con las carpetas debajo de una que
// lleva un `-v` en el medio del nombre (`…/t85-vAdYj9/…`, la carpeta temporal que le dio a la CI otra prueba). Un
// `printf` con un `-v` en cualquier lugar después dejaba el comando sin leer, aunque fuera el medio de una ruta: `$F`
// pasaba a ser un comodín sobre la carpeta llena. Salía en rojo una vez cada tanto, según el nombre al azar de la
// carpeta temporal de la corrida.
test('T6 RutaConGuionVEnElMedio_NoEsUnPrintfV — con las carpetas debajo de `…/t85-vAdYj9/` sigue pasando', () => {
  const conV = path.join(tmp('t1504-t6_'), 't85-vAdYj9');
  fs.mkdirSync(conV);
  const { c, llena } = guionDeUnaCopia(conV);
  assert.equal(freno(c, llena), '');
});

// 🔴 Falla con («escritura directa al estado del pipeline»): `python3 -c "…; d['k']='v'; json.dump(d,
// open('$T/pase-2/rep-2.json','w'))"` con `T` en la carpeta temporal de la sesión, y un guion del arnés instalado en el
// mismo comando (que escribe el estado): el `d['k']=` del programa de Python se leía como una asignación de arreglo del
// shell y dejaba `$T` sin resolver, que podía ser el estado.
test('T4 ProgramaDePythonConSubindice_NoPierdeLasVariables — escribir en la carpeta temporal pasa', () => {
  const casa = tmp('t1504-casa-');
  const state = path.join(casa, '.tycon', 'state');
  const t = tmp('t1504-job-');
  fs.mkdirSync(path.join(t, 'pase-2'));
  const salida = path.join(t, 'tarea.output');
  fs.writeFileSync(salida, '{"result":{"a":1}}');
  const turno = `node ${enBash(path.join(ARNES, 'scripts', 'tools', 'heavy-turn.js'))} release --reserve 2>&1 | tail -1`;
  const c = `T=${enBash(t)}; O=${enBash(salida)}; python3 -c "\nimport json;d=json.load(open('$O'))['result']; d['huella_del_carril']='9540b23f'; json.dump(d,open('$T/pase-2/rep-2.json','w'),ensure_ascii=False,indent=2)"; echo "exit $?"; ${turno}`;
  assert.equal(freno(c, t, state, [ARNES]), '');
  // y al estado del arnés de verdad, sigue frenando
  const alEstado = `T=${enBash(state)}; python3 -c "\nimport json;d={}; d['k']='v'; json.dump(d,open('$T/pase-2/rep-2.json','w'))"; ${turno}`;
  assert.match(freno(alEstado, t, state, [ARNES]), /ESTADO DEL PIPELINE/);
});

test('T5 LectorDeVariables_SoloLoQueNoAsigna — el destino de una redirección y el texto entre comillas se leen; lo que asigna, no', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/a.cs', { env: {} }).sinResolver;
  // se leen: el destino de la redirección de un printf no es un argumento, y adentro de unas comillas no se asigna
  for (const lee of ['printf x > $F', 'printf x >> $F/a', 'printf %s a 2>$E', 'printf x 1>$F', 'printf x <$F', 'printf x>$F',
    'python3 -c "d[\'k\']=1"', "python3 -c \"import json; d={}; d['a']='b'\"", 'echo "$(D[0]=/etc)"',
    // un `-v` en el medio de una palabra escrita tal cual no es la opción de printf (T-1815)
    'printf x; ls /tmp/t85-vAdYj9/a', 'printf x > /tmp/mi-venv/a', 'printf a-vD /etc', 'printf x /-vD']) {
    assert.deepEqual(v(`D=/tmp/x; F=/tmp/y; ${lee}; cat > $D/a.cs`), [], lee);
  }
  // no se leen: un printf con un `$` o un `-v` en sus argumentos, y las asignaciones de arreglo del shell actual
  for (const asigna of ['printf $P D > f', 'printf x > $F -vD /etc', 'printf x > $F $P D', 'printf x <(cat $F) $P D', 'D[0]=/etc',
    'D[0]="/etc"', 'x="a"; D[0]=/etc', 'eval "D[0]=/etc"', "eval 'D[0]=/etc'", 'declare "D[0]=/etc"', 'typeset "D[0]=/etc"',
    'local "D[0]=/etc"', 'readonly "D[0]=/etc"', 'export D[0]=/etc', 'D["0"]=/etc',
    // y el `-v` que puede quedar al principio de la palabra sigue contando: detrás de unas comillas vacías, de una
    // expansión vacía, entre llaves o en un `$'…'` (T-1815)
    'printf ""-vD /etc', "printf ''-vD /etc", 'printf x; printf $E-vD /etc', 'printf x; printf "$E"-vD /etc',
    'printf $(true)-vD /etc', 'printf {,-vD} /etc', "printf $'-vD' /etc", 'printf x; grep -v y /tmp/t85-vAdYj9/a',
    'printf x; V=-vD; printf "$V" /etc']) {
    assert.deepEqual(v(`D=/tmp/x; F=/tmp/y; ${asigna}; cat > $D/a.cs`), ['D'], asigna);
  }
});

// 🔴 Falla con (T-1818): el primer argumento de un `printf` armado entre comillas (`"$V"`, `"$@"`, `"${V#x}"`) o con una
// tilde puede valer `-vD`, y el shell deja `D=/etc`; el lector lo leía con las comillas vaciadas y seguía leyendo
// `$D/a.cs` como `/tmp/x/a.cs`. El `-v` en el medio de una ruta escrita tal cual (T-1815) y una expansión que no es el
// primer argumento siguen sin frenar, y tampoco lo que deja detrás de la expansión algo que no cierra un nombre.
test('T7 PrintfConPrimerArgumentoArmado_DejaLaVariableSinLeer — una expansión entre comillas o una tilde delante pueden ser su -v', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/a.cs', { env: {} }).sinResolver;
  for (const asigna of ['V=-vD; printf "$V" /etc', 'HOME=-vD; printf ~ /etc', 'set -- -vD /etc; printf "$@"', 'V=-v; printf "$V" D /etc',
    // la que T-1815 dejó de tapar de rebote
    'printf x; V=x-vD; printf "${V#x}" /etc',
    // detrás de sus redirecciones, de unas comillas vacías o de un envoltorio, igual
    'printf >&2 "$V" /etc', 'printf 2>/dev/null "$V" /etc', 'printf &>/dev/null "$V" /etc', 'printf > "$F" "$V" /etc',
    'printf """$V" /etc', 'command printf "$V" /etc', 'builtin printf "$(echo -vD)" /etc', 'noglob printf "$V" D /etc',
    'true && printf "$V" /etc', 'printf "`echo -vD`" /etc', 'repeat 1 printf "$V" D /etc', 'PWD=-vD; printf ~+ /etc',
    // con un guion escrito delante de la expansión, pegado a su redirección, o detrás de un destino raro (revisión de Fable)
    'V=vD; printf "-$V" /etc', 'V=vD; printf -"$V" /etc', 'printf>/dev/null "$V" /etc', 'printf>&2 "$V" /etc',
    'printf&>/dev/null "$V" /etc', 'printf >|/dev/null "$V" /etc', 'printf > a\\ b "$V" /etc', 'printf > >(cat -n) "$V" /etc',
    'printf < <(echo a b) "$V" /etc', 'printf "$V]" /etc',
    // comillas adentro de la sustitución, barras afuera, una cuenta con blancos y las formas de zsh (segunda vuelta)
    'printf "$(cat "f")" /etc', 'printf "${V:-"x"}" /etc', 'printf "${V#"x"}" /etc', 'V=vD; printf \\-"$V" /etc',
    'V=-v; printf "$V"\\D /etc', 'x=$((1 + 2)) printf "$V" /etc', 'printf > $((1 + 2)) "$V" /etc', 'printf "$=V" /etc',
    'printf "$V:h" D /etc', 'for x (a) printf "$V" D /etc', 'printf "$@"',
    // las redirecciones de zsh que terminan en `|` o `&`, y la forma corta con algo entre el `)` y el printf (tercera vuelta)
    'printf >&|/dev/null "$V" D /etc', 'printf >>|/dev/null "$V" D /etc', 'printf &>|/dev/null "$V" D /etc',
    'printf >>&/dev/null "$V" D /etc', 'printf >>&|/dev/null "$V" D /etc', 'for x (a) builtin printf "$V" D /etc',
    'for x (a) noglob printf "$V" D /etc', 'for x (a) \\printf "$V" D /etc', 'for x (a) >/dev/null printf "$V" D /etc']) {
    assert.deepEqual(v(`D=/tmp/x; F=/tmp/y; ${asigna}; cat > $D/a.cs`), ['D'], asigna);
  }
  for (const lee of ['printf x; ls /tmp/t85-vAdYj9/a', 'printf "%s\\n" "$V"', 'printf "[%s]" "$V"', 'printf "Hola $V\\n"',
    'printf -- "$V" /etc', 'printf "" "$V"', 'printf x > "$F"', 'X=$(printf "$V")', "grep -c 'printf \"$V\"' a.txt",
    // lo que queda detrás de la expansión no cierra un nombre (`D\n`, `D/x`): el shell no asigna; y `printf` que no es el comando
    'printf "$MSG\\n"', 'printf "${RED}error${NC}\\n" >&2', 'printf "$V"/x y', 'printf ~/x y', 'grep -rn printf "$F"', 'echo printf "$V"',
    // un solo argumento simple: sin formato detrás, no asigna
    'printf "$MSG" > "$F"', 'printf "${GREEN}listo"',
    // el `$` adentro de comillas simples vale su texto (el único comando del corpus que pasaba a frenar)
    "printf '#!/bin/sh\\nkill -9 $$\\n' > \"$F\"", "printf '%s $V' a"]) {
    assert.deepEqual(v(`D=/tmp/x; F=/tmp/y; ${lee}; cat > $D/a.cs`), [], lee);
  }
});

// 🔴 Falla con (CodeQL js/redos en el #3078): la palabra simple se reconocía con una expresión que podía partir `$A0` de
// dos formas (`$A0`, o `$A` y `0`); con `"$A0$A0…` y algo que no la cierra (`$(x)`), el tiempo se duplicaba por cada
// repetición (24, medio segundo; 34, minutos). Ahora se recorre a mano, una vez por letra: con 4n repeticiones cuesta
// del orden de 4 veces lo de n, en tiempo de procesador.
test('T8 PrimerArgumentoLargo_SeLeeEnTiempoLineal — `"$A0$A0…$(x)"` no se traba', () => {
  const recorrido = (n) => () => assert.deepEqual(
    expandirRuta(`D=/tmp/x; printf "$A${'0$A'.repeat(n)}$(x)" /etc; cat > $D/a.cs`, '$D/a.cs', { env: {} }).sinResolver, ['D'],
    'no llegó a mirar el primer argumento del printf, así que no se midió nada');
  const procesador = (n) => Math.min(...[0, 1, 2].map(() => tiempoDeProcesador(recorrido(n))));
  const [chico, grande] = [procesador(5000), procesador(20000)];
  assert.ok(vecesMas(grande, chico) < 8, `no es lineal: ${chico.toFixed(1)} ms de procesador con n y ${grande.toFixed(1)} ms con 4n`);
});
