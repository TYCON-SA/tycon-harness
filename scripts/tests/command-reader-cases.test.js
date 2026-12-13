#!/usr/bin/env node
'use strict';
// command-reader-cases.test.js — la tabla de casos del lector común de comandos (U1b): cada falla vieja de la familia
// «lector de comandos» es un caso, y el lector común los pasa todos. Más el contrato de los nombres viejos, que reenvían
// al lector común y devuelven lo mismo que antes. Sólo lee texto: no corre ningún comando.
// stable-data: no crea commits ni lee el reloj; los `git commit` de los casos son texto que el lector lee.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const P = require('../lib/shell-parse');
const TABLA = require('./fixtures/command-reader-cases.json');

const CARPETA = '/w';
const CASA = '/h';

const lugar = (x) => x.ruta || x.nombre;

/** Lo que el lector dice del caso, comparado con lo que la tabla espera. */
function revisar(caso) {
  const cmd = Array.isArray(caso.cmd) ? caso.cmd.join('\n') : caso.cmd;
  const r = P.leerComando(cmd, { cwd: CARPETA, home: CASA });
  const programas = r.comandos.map((c) => c.programa);
  const mostrar = () => JSON.stringify({ programas, via: r.comandos.map((c) => c.via), escrituras: r.escrituras.map(lugar), corridos: r.corridos.map(lugar), eyc: r.escritoYCorrido.map(lugar), textos: r.textos, dudas: r.dudas });
  for (const p of caso.corre || []) assert.ok(programas.includes(p), `tendría que correr ${p}: ${mostrar()}`);
  for (const p of caso.noCorre || []) assert.ok(!programas.includes(p), `${p} es texto, no corre: ${mostrar()}`);
  for (const [p, via] of Object.entries(caso.via || {})) {
    assert.ok(r.comandos.some((c) => c.programa === p && c.via === via), `${p} tendría que correr por «${via}»: ${mostrar()}`);
  }
  for (const [p, palabras] of Object.entries(caso.palabras || {})) {
    const c = r.comandos.find((x) => x.programa === p);
    assert.ok(c, `no corre ${p}: ${mostrar()}`);
    assert.deepStrictEqual(c.palabras, palabras, `las palabras de ${p}`);
  }
  for (const [p, crudas] of Object.entries(caso.crudas || {})) {
    const c = r.comandos.find((x) => x.programa === p);
    assert.ok(c, `no corre ${p}: ${mostrar()}`);
    assert.deepStrictEqual(c.crudas, crudas, `las palabras escritas de ${p}`);
  }
  for (const [p, asignaciones] of Object.entries(caso.asignaciones || {})) {
    const c = r.comandos.find((x) => x.programa === p);
    assert.ok(c, `no corre ${p}: ${mostrar()}`);
    assert.deepStrictEqual(c.asignaciones, asignaciones, `las asignaciones de adelante de ${p}`);
  }
  for (const [p, valor] of Object.entries(caso.porTuberia || {})) {
    const c = r.comandos.find((x) => x.programa === p);
    assert.ok(c, `no corre ${p}: ${mostrar()}`);
    assert.strictEqual(c.porTuberia, valor, `${p} recibe por la tubería`);
  }
  for (const [p, carpeta] of Object.entries(caso.carpeta || {})) {
    const c = r.comandos.find((x) => x.programa === p);
    assert.ok(c, `no corre ${p}: ${mostrar()}`);
    assert.strictEqual(c.carpeta, carpeta, `la carpeta de ${p}`);
  }
  for (const [p, carpeta] of Object.entries(caso.carpetaSiSale || {})) {
    const c = r.comandos.find((x) => x.programa === p);
    assert.ok(c, `no corre ${p}: ${mostrar()}`);
    assert.strictEqual(c.carpetaSiSale, carpeta, `la carpeta de ${p} si cada cd salió`);
  }
  const escritos = r.escrituras.map(lugar);
  for (const e of caso.escribe || []) assert.ok(escritos.includes(e), `tendría que escribir ${e}: ${mostrar()}`);
  for (const e of caso.noEscribe || []) assert.ok(!escritos.includes(e), `no escribe ${e}: ${mostrar()}`);
  const corridos = r.corridos.map(lugar);
  for (const e of caso.correArchivo || []) assert.ok(corridos.includes(e), `tendría que correr el archivo ${e}: ${mostrar()}`);
  for (const t of caso.texto || []) assert.ok(r.textos.includes(t), `«${t}» es texto: ${mostrar()}`);
  // la marca interna de «no sé» no sale nunca como texto ni como lo escrito
  assert.ok(!r.textos.some((t) => t.includes("\u0001")) && !r.escrituras.some((e) => typeof e.texto === "string" && e.texto.includes("\u0001")), `la marca de «no sé» salió como texto: ${mostrar()}`);
  for (const [desde, hasta] of caso.copias || []) {
    assert.ok(r.copias.some((c) => c.desde.some((d) => lugar(d) === desde) && lugar(c.hasta) === hasta), `copia de ${desde} a ${hasta}: ${JSON.stringify(r.copias)}`);
  }
  // siempre: lo escrito y corrido es exactamente lo de la tabla (sin el campo, nada)
  assert.deepStrictEqual(r.escritoYCorrido.map(lugar).sort(), [...(caso.escritoYCorrido || [])].sort(), `lo escrito y corrido: ${mostrar()}`);
  // el texto que lleva lo escrito y corrido (U1c: el grupo redirigido), y si el cruce es una duda (lo corrido no se sabe)
  for (const [donde, texto] of Object.entries(caso.textoEscrito || {})) {
    assert.ok(r.escritoYCorrido.some((x) => lugar(x) === donde && x.escritura.texto === texto), `lo escrito en ${donde} tendría que ser ${JSON.stringify(texto)}: ${mostrar()}`);
  }
  // lo escrito con una palabra que no se sabe: el texto exacto es null y queda el aproximado
  for (const [donde, aprox] of Object.entries(caso.aprox || {})) {
    assert.ok(r.escritoYCorrido.some((x) => lugar(x) === donde && x.escritura.texto === null && x.escritura.aprox === aprox), `lo escrito en ${donde} tendría que ser aproximadamente ${JSON.stringify(aprox)}: ${mostrar()}`);
  }
  if (caso.dudoso !== undefined) assert.ok(r.escritoYCorrido.every((x) => !!x.dudoso === caso.dudoso), `el cruce tendría que ser dudoso=${caso.dudoso}: ${mostrar()}`);
  if (caso.etapas) assert.deepStrictEqual(r.etapasPorTuberia.map((e) => e.texto.trim()), caso.etapas, "las etapas que reciben por la tubería");
  if (caso.duda === true) assert.ok(r.dudas.length > 0, `tendría que decir que no pudo leer algo: ${mostrar()}`);
  if (caso.duda === false) assert.deepStrictEqual(r.dudas, [], 'no tendría que dudar');
}

test('LectorComun_Tabla_TieneLasFichasAbiertas — la tabla trae T-972 y T-974, y los casos de T-962, T-967, T-971 y T-998', () => {
  const fichas = new Set(TABLA.casos.flatMap((c) => c.fichas));
  for (const f of ['T-972', 'T-974', 'T-962', 'T-967', 'T-971', 'T-998']) assert.ok(fichas.has(f), f);
  assert.ok(TABLA.casos.length >= 60, `la tabla tiene ${TABLA.casos.length} casos`);
});

for (const [i, caso] of TABLA.casos.entries()) {
  test(`LectorComun_Tabla_${String(i + 1).padStart(2, '0')} — ${caso.fichas.join(', ')}: ${caso.que}`, () => revisar(caso));
}

test('LectorComun_TiposDePowerShell_TiempoAcotado — un texto que empieza con [ y repite .][ no hace retroceder la expresión (CodeQL)', () => {
  // con la expresión de antes, 24 repeticiones tardaban 0,2 s y 28, 16 s: cada una de más duplica el tiempo
  const text = `pwsh -Command '[${'.]['.repeat(27)}x'`;
  const start = process.hrtime.bigint();
  P.leerComando(text, { cwd: CARPETA, home: CASA });
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(elapsedMs < 1000, `tardó ${Math.round(elapsedMs)} ms`);
});

test('LectorComun_NoMiraElDisco — lee igual sin carpeta: una ruta relativa queda sin leer y el nombre se compara igual', () => {
  const r = P.leerComando('echo x > a.sh; bash a.sh', { cwd: null, home: CASA });
  assert.strictEqual(r.escrituras[0].ruta, null);
  assert.strictEqual(r.escritoYCorrido.length, 1, 'mismo nombre, carpeta sin leer: se toma como el mismo archivo');
});

test('LectorComun_NombresViejos_Reenvian — command-tokens y command-readers devuelven lo mismo que antes, desde el lector común', () => {
  const fichas = require('../lib/command-tokens.js');
  const lectores = require('../lib/command-readers.js');
  assert.strictEqual(fichas, P.fichasDePlataforma);
  assert.strictEqual(lectores, P.lectoresDePlataforma);
  assert.deepStrictEqual(Object.keys(fichas).sort(), ['CIERTO', 'FALSO', 'esCierto', 'esFalso', 'esOpcion', 'esPalabra', 'fichas', 'flagDe', 'pideAyuda', 'segmentos', 'sinBordes', 'textoDe', 'tieneEscape', 'valorDe'].sort());
  assert.deepStrictEqual(Object.keys(lectores).sort(), ['buscarLector', 'lectorDe']);
  // las de arriba del lector común no cambian de nombre: `segmentos` sigue siendo el partidor de siempre
  assert.notStrictEqual(P.segmentos, fichas.segmentos);
  assert.deepStrictEqual(P.segmentos('a && b').map((s) => s.texto), ['a', 'b']);
  assert.strictEqual(typeof lectores.buscarLector('programa-que-no-existe'), 'object');
  assert.strictEqual(path.basename(require.resolve('../lib/command-tokens.js')), 'command-tokens.js');
});

// 🔴 Falla con: entregar sólo la palabra expandida por el lector. Un freno que expande las variables a su manera
//    (command-vars.js, que ante una asignación que puede no haber pasado dice «no sé») no tiene de dónde leerla.
test('LectorComun_Crudo_LaPalabraComoEstaEscrita — redirección, tee, copia, sed -i, dd y curl -o', () => {
  const crudoDe = (cmd, de = 'escrituras') => {
    const r = P.leerComando(cmd, { cwd: CARPETA, home: CASA, env: {} });
    return de === 'copias' ? r.copias.map((c) => c.hasta.crudo) : r.escrituras.map((e) => e.crudo);
  };
  assert.deepStrictEqual(crudoDe('true && D=/x; echo > "$D"/a.cs'), ['"$D"/a.cs'], 'la redirección');
  assert.deepStrictEqual(crudoDe('echo x | tee $OUT/b.cs'), ['$OUT/b.cs'], 'tee');
  assert.deepStrictEqual(crudoDe("sed -i 's/a/b/' \"$F\""), ['"$F"'], 'sed -i');
  assert.deepStrictEqual(crudoDe('dd if=/dev/zero of=$D/c.bin'), ['$D/c.bin'], 'dd of=');
  assert.deepStrictEqual(crudoDe('curl -s --output="$D/d.json" https://x'), ['"$D/d.json"'], 'curl --output=');
  assert.deepStrictEqual(crudoDe('cp a $DEST', 'copias'), ['$DEST'], 'cp: un destino que no se sabe trae su palabra');
  assert.deepStrictEqual(crudoDe('cp -t "$D" a b', 'copias'), ['"$D"'], 'cp -t');
  assert.deepStrictEqual(crudoDe('mv a b c/', 'copias'), ['c/'], 'mv a una carpeta');
  const r = P.leerComando('X=/x; cp $X/a ~/b', { cwd: CARPETA, home: CASA, env: {} });
  assert.deepStrictEqual(r.copias[0].desde.map((d) => d.crudo), ['$X/a'], 'los orígenes también');
  assert.strictEqual(r.copias[0].hasta.nombre, '/h/b', 'el nombre sigue expandido como antes');
});

// 🔴 Falla con: leer `-o -` como un archivo llamado «-»: es la salida estándar, y el freno de escrituras frenaría por él.
test('LectorComun_SalidaEstandar_NoEsArchivo — curl y wget con `-o -`, `-o-` y `--output=-` no escriben', () => {
  for (const cmd of ['wget -O - http://x', 'curl -o - http://x', 'curl -so- http://x', 'curl --output=- http://x', 'wget --output-document - http://x']) {
    assert.deepStrictEqual(P.leerComando(cmd, { cwd: CARPETA, home: CASA }).escrituras, [], cmd);
  }
  assert.deepStrictEqual(P.leerComando('curl -o a.js http://x', { cwd: CARPETA, home: CASA }).escrituras.map(lugar), ['/w/a.js']);
});

// 🔴 Falla con: no marcar la carpeta que vino por `-t`: el freno de escrituras no puede contar cada archivo que llega a ella.
test('LectorComun_CopiaConT — `-t carpeta`, `-tcarpeta` y `--target-directory` marcan conT; la carpeta al final no', () => {
  for (const cmd of ['cp -t src a.ts b.md', 'cp a.cs -tsrc b.cs', 'mv --target-directory=src a.ts', 'install -t src a.sh']) {
    const [c] = P.leerComando(cmd, { cwd: CARPETA, home: CASA }).copias;
    assert.strictEqual(c && c.conT, true, cmd);
    assert.strictEqual(lugar(c.hasta), '/w/src', cmd);
  }
  assert.strictEqual(P.leerComando('cp a.ts src/', { cwd: CARPETA, home: CASA }).copias[0].conT, undefined);
});

// 🔴 Falla con: tomar por opción un nombre que empieza con `-` después de `--` (pase adversarial de U1c): `mv -- -a src/b.js`
//    no tenía destino, y el freno de escrituras lo dejaba pasar.
// 🔴 Falla con: buscar el cierre de cada heredoc en todo lo que sigue, una vez por renglón: con miles de `<<X` sin cerrar
//    crece al cuadrado, y el freno de escrituras pasaba su tope en la CI (bash-write-variables T26).
test('LectorComun_HeredocsSinCierre_CreceEnLineaRecta — miles de `<<X` sin cerrar', () => {
  const medir = (n) => {
    const texto = 'cat <<X1\n'.repeat(n) + 'SP=/tmp/x; cat > $SP/a.cs';
    P.heredocsLeidos(texto, {});
    const t0 = process.hrtime.bigint();
    P.heredocsLeidos(texto, {});
    return Number(process.hrtime.bigint() - t0) / 1e6;
  };
  const chico = medir(1250);
  const grande = medir(10000);
  assert.ok(grande < chico * 24 + 50, `10000 tardó ${grande.toFixed(0)} ms y 1250 tardó ${chico.toFixed(0)} ms: no crece en línea recta`);
});

// 🔴 Falla con: releer una sustitución sin cerrar en cada nivel (150 KB de `>$(` costaban seis lecturas enteras y el
//    freno de escrituras pasaba su tope en la cola de merge, BLANKS5), o dejar de leerla: el shell no corre el comando
//    (error de sintaxis), pero se lee una vez, y lo que tiene adentro sin cerrar queda como duda, nunca como «nada».
test('LectorComun_SustitucionSinCerrar_SeLeeUnaVez — lo de adentro cuenta; lo sin cerrar de adentro, duda', () => {
  const leer = (cmd) => P.leerComando(cmd, { cwd: CARPETA, home: CASA });
  for (const cmd of ['echo $(cp a src/x.cs', 'echo <(cp a src/x.cs', 'echo `cp a src/x.cs', 'echo $(echo $(cp a src/x.cs))']) {
    assert.strictEqual(leer(cmd).copias.length, 1, cmd);
  }
  const anidada = leer('echo $(echo $(cp a src/x.cs');
  assert.ok(anidada.copias.length === 1 || anidada.dudas.length > 0, JSON.stringify(anidada.dudas));
});

test('LectorComun_Copia_DobleGuion — después de `--`, un nombre con `-` es un archivo, esté donde esté', () => {
  for (const [cmd, desde, hasta] of [
    ['mv -- -a src/b.js', ['-a'], '/w/src/b.js'],
    ['cp x.txt -- -c.json', ['x.txt'], '/w/-c.json'],
    ['install -- -d src/x', ['-d'], '/w/src/x'],
    ['ln -s -- -a src/b.js', ['-a'], '/w/src/b.js'],
  ]) {
    const [c] = P.leerComando(cmd, { cwd: CARPETA, home: CASA }).copias;
    assert.ok(c, `${cmd}: sin copia`);
    assert.deepStrictEqual(c.desde.map((d) => d.crudo), desde, cmd);
    assert.strictEqual(lugar(c.hasta), hasta, cmd);
  }
  assert.strictEqual(P.leerComando('install -d src/x', { cwd: CARPETA, home: CASA }).copias.length, 0);
});

// 🔴 Falla con: tomar `<(…)` o `>(…)` entre comillas dobles por una sustitución de proceso: lo de después del `)` se leía
//    fuera de sus comillas, y `echo "<a>(b)</a>" && ls` escribía en un archivo llamado «"».
test('LectorComun_SustitucionDeProceso_EntreComillasEsTexto — `"<a>(b)</a>"` no escribe; `>(…)` sin comillas, sí', () => {
  for (const cmd of ['echo "<a>(b)</a>" && ls', `python3 -c "x=r'<s>(.*?)</s>'" && ls`]) {
    assert.deepStrictEqual(P.leerComando(cmd, { cwd: CARPETA, home: CASA }).escrituras, [], cmd);
  }
  assert.ok(P.leerComando('echo x | tee >(cat > a.cs)', { cwd: CARPETA, home: CASA }).escrituras.map(lugar).includes('/w/a.cs'));
  assert.deepStrictEqual(P.leerComando('echo "$(cat > b.cs)"', { cwd: CARPETA, home: CASA }).escrituras.map(lugar), ['/w/b.cs']);
});

// 🔴 Falla con: tomar por comentario un `#` detrás de un blanco escapado, o dejar que uno adentro de comillas invertidas
//    siga después de la que las cierra: lo que venía después en el renglón no corría para el lector, y sí para el shell.
test('LectorComun_Comentario_DondeElShellNoVeUno — tras un blanco escapado, en `${…}`, comillas invertidas, pegado a `)`: lo de después corre', () => {
  for (const cmd of ['echo a\\ #; cp a.ts b.cs', 'echo `true #x`; cp a.ts b.cs', 'echo ${H:-a #b}; cp a.ts b.cs',
    'echo $(date)#b; cp a.ts b.cs', 'cat <(echo a)#b; cp a.ts b.cs', 'echo "$(echo "a #b")"; cp a.ts b.cs']) {
    assert.ok(P.leerComando(cmd, { cwd: CARPETA, home: CASA }).comandos.some((c) => c.programa === 'cp'), cmd);
  }
  assert.ok(!P.leerComando('echo a #; cp a.ts b.cs', { cwd: CARPETA, home: CASA }).comandos.some((c) => c.programa === 'cp'));
});

// 🔴 Falla con: no dejar a un freno leer sin seguir lo escrito, o dejar de nombrarlo en `escritoYCorrido`.
test('LectorComun_SeguirLoEscrito — con false, lo escrito no se lee como comandos pero se sigue nombrando', () => {
  const cmd = "cat > a.sh <<'EOF'\necho x > b.cs\nEOF\nbash a.sh";
  const siguiendo = P.leerComando(cmd, { cwd: CARPETA, home: CASA });
  const sin = P.leerComando(cmd, { cwd: CARPETA, home: CASA, seguirLoEscrito: false });
  assert.deepStrictEqual(siguiendo.escrituras.map(lugar), ['/w/a.sh', '/w/b.cs']);
  assert.deepStrictEqual(sin.escrituras.map(lugar), ['/w/a.sh']);
  assert.deepStrictEqual(sin.escritoYCorrido.map(lugar), ['/w/a.sh']);
});

// ── lo que el lector le da a un freno que pasa a leer con él (U1c: el freno de guardar) ─────────────────────────────

// 🔴 Falla con: un freno que no puede decir qué redirección es de qué comando, ni de qué palabra escrita sale cada palabra
// (una variable, `~`, una llave), ni cuán hondo corre un comando, ni qué sale sólo de leer lo escrito y corrido.
test('LectorComun_ParaUnFreno_PasoYHeredoc — cada comando dice su orden y el heredoc que recibe', () => {
  const r = P.leerComando('echo a > x.txt; cat x.txt', { cwd: CARPETA, home: CASA });
  const [echo, cat] = r.comandos;
  const w = r.escrituras.find((e) => e.nombre === 'x.txt' || e.ruta === '/w/x.txt');
  assert.ok(w, JSON.stringify(r.escrituras));
  assert.ok(echo.paso < w.paso && w.paso < cat.paso, 'la redirección va después de su comando y antes del siguiente');
  const h = P.leerComando("python3 - <<'E'\nprint(1)\nE", { cwd: CARPETA, home: CASA }).comandos[0];
  assert.strictEqual(h.heredoc, 'print(1)');
  assert.strictEqual(P.leerComando('python3 x.py', { cwd: CARPETA, home: CASA }).comandos[0].heredoc, undefined);
});

test('LectorComun_ParaUnFreno_CrudaDe — lo escrito de cada palabra, también con una llave; null si un envoltorio parte un texto', () => {
  const c = P.leerComando('git -C "$D" log {a,b} ~/x', { cwd: CARPETA, home: CASA }).comandos[0];
  assert.strictEqual(c.crudaDe.length, c.palabras.length);
  assert.deepStrictEqual(c.crudaDe, ['git', '-C', '"$D"', 'log', '{a,b}', '{a,b}', '~/x']);
  const e = P.leerComando("env -S 'git commit -m x'", { cwd: CARPETA, home: CASA }).comandos.find((x) => x.programa === 'git');
  assert.ok(e, 'env -S corre git');
  assert.strictEqual(e.crudaDe, null);
});

test('LectorComun_ParaUnFreno_Hondo — cuántos textos hay entre el comando de arriba y cada uno', () => {
  const r = P.leerComando('echo $(echo $(git status))', { cwd: CARPETA, home: CASA });
  assert.deepStrictEqual(r.comandos.map((c) => `${c.programa}:${c.hondo}`).sort(), ['echo:0', 'echo:1', 'git:2']);
});

test('LectorComun_ParaUnFreno_LoEscritoAparte — las dudas y los comandos que salen sólo de lo escrito y corrido', () => {
  const r = P.leerComando("printf '%s\\n' '$X push' > s.sh; bash s.sh", { cwd: CARPETA, home: CASA });
  assert.ok(r.dudas.length, JSON.stringify(r.dudas));
  assert.deepStrictEqual(r.dudasDeLoEscrito, r.dudas, 'la duda sale de leer el guion');
  assert.strictEqual(r.comandosDeArriba, 2, 'printf y bash');
  assert.ok(r.comandos.slice(2).every((c) => c.via === 'escrito'), JSON.stringify(r.comandos.map((c) => c.via)));
  const solo = P.leerComando('$X push', { cwd: CARPETA, home: CASA });
  assert.deepStrictEqual(solo.dudasDeLoEscrito, []);
  assert.strictEqual(solo.comandosDeArriba, solo.comandos.length);
});

test('LectorComun_ParaUnFreno_AsignacionDelEnvoltorio — env A="$A" cmd: la asignación de valor no sabido no es el programa', () => {
  const r = P.leerComando('env PATH="$PATH" node x.js', { cwd: CARPETA, home: CASA });
  assert.deepStrictEqual(r.comandos.map((c) => c.programa), ['node']);
  assert.deepStrictEqual(r.dudas, []);
});

test('LectorComun_ParaUnFreno_DestinoComoSeEscribio — una redirección trae su destino escrito; tee no', () => {
  const r = P.leerComando('T=/tmp/z; echo a > "$T/d.log"; echo b | tee c.txt', { cwd: CARPETA, home: CASA });
  const red = r.escrituras.find((e) => e.como === '>');
  assert.strictEqual(red.ruta, '/tmp/z/d.log');
  assert.strictEqual(red.cruda, '"$T/d.log"');
  assert.strictEqual(r.escrituras.find((e) => e.como === 'tee').cruda, undefined);
});

test('LectorComun_ComentarioEnComillasInvertidas — termina en la comilla que cierra: lo de después corre', () => {
  const r = P.leerComando('echo `echo hi # x`; git status', { cwd: CARPETA, home: CASA });
  assert.ok(r.comandos.some((c) => c.programa === 'git' && c.via === 'directo'), JSON.stringify(r.comandos.map((c) => c.programa)));
  const s = P.leerComando('echo hi # `x`; git status', { cwd: CARPETA, home: CASA });
  assert.ok(!s.comandos.some((c) => c.programa === 'git'), 'arriba, el comentario llega al fin del renglón');
  // pegado a la comilla invertida que cierra, `#` es parte de la palabra: no comenta
  const u = P.leerComando('echo `echo a`#x; git status', { cwd: CARPETA, home: CASA });
  assert.ok(u.comandos.some((c) => c.programa === 'git' && c.via === 'directo'), JSON.stringify(u.comandos.map((c) => c.programa)));
});

test('LectorComun_ParentesisEnUnComentario — el `)` de un comentario no cierra la sustitución', () => {
  const r = P.leerComando('echo "$(# nota )\ngit status)"', { cwd: CARPETA, home: CASA });
  assert.ok(r.comandos.some((c) => c.programa === 'git' && c.via === 'sustitucion'), JSON.stringify(r.comandos.map((c) => [c.via, c.programa])));
});

test('LectorComun_HeredocEnUnaSustitucion — el apóstrofo del cuerpo no abre una comilla: se lee una vez, sin dudas', () => {
  const r = P.leerComando("git commit -m \"$(cat <<'EOF'\nun \"mensaje\" que dice it's\nEOF\n)\" && git status", { cwd: CARPETA, home: CASA });
  assert.deepStrictEqual(r.dudas, []);
  assert.deepStrictEqual(r.comandos.map((c) => c.programa), ['cat', 'git', 'git']);
  // `$((1<<2))` no es un heredoc: lo de abajo se lee
  const s = P.leerComando('echo "$((1<<2))"\ngit status', { cwd: CARPETA, home: CASA });
  assert.ok(s.comandos.some((c) => c.programa === 'git'), JSON.stringify(s.comandos.map((c) => c.programa)));
});

test('LectorComun_FlockConElTextoAntesDelCandado — `flock -c texto candado` corre el texto en un shell', () => {
  for (const cmd of ["flock -c 'git status' /tmp/l", "flock -n -c 'git status' /tmp/l", "flock -w 5 -c 'git status' /tmp/l",
    "flock --command='git status' /tmp/l", "flock /tmp/l -c 'git status'"]) {
    const r = P.leerComando(cmd, { cwd: CARPETA, home: CASA });
    assert.ok(r.comandos.some((c) => c.programa === 'git'), `«${cmd}»: ${JSON.stringify(r.comandos.map((c) => c.programa))}`);
  }
});
