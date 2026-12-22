#!/usr/bin/env node
'use strict';
/**
 * command-vars-real-shells.test.js — el lector de variables del freno de escrituras contra bash y zsh de verdad.
 *
 * QUÉ CUIDA: que el lector propio (`expandirRuta` de lib/command-vars.js), que decide, dé el valor que imprime bash o
 * «no sé», nunca otro valor. Donde zsh imprime distinto o aborta y el lector propio da el valor de bash, la diferencia
 * se imprime sin dar rojo: qué hacer con ella se decide con su medición, fuera de esta prueba. La lectura con el lector
 * común (`leerComando`) se mide igual y sus contraejemplos se imprimen sin dar rojo: son el dato para decidir cuándo el
 * lector común pasa a decidir.
 *
 * La referencia son zsh y el /bin/bash 3.2 de las Mac del equipo (scripts/tests/lib/reference-shells.js): fuera de ella
 * la comparación se saltea diciéndolo, y en ella, sin bash o sin zsh, esa mitad dice «no medido» y no cuenta como verde.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/command-vars-real-shells.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ_ARNES = path.resolve(SCRIPTS, '..', '..', '..');
const REF = require(path.join(RAIZ_ARNES, 'scripts', 'tests', 'lib', 'reference-shells.js'));

// 🔴 Falla con: una comparación que sale verde porque falta un shell, o que corre contra un bash que no es la referencia.
test('CommandVars_SinZsh_NoMedido @story-10.32 @ac-16', () => {
  // sin zsh en el PATH, en la plataforma de referencia: esa mitad dice «no medido», y no es verde
  const shells = REF.shellsDeReferencia({ ...process.env, PATH: '/sin-shells-aca' });
  const estado = REF.estadoDeLaMedicion(shells, { plataforma: 'darwin', versionBash: '3.2' });
  assert.strictEqual(estado.medir, true);
  assert.ok(estado.noMedido.some((n) => /zsh/.test(n)), JSON.stringify(estado));
  assert.notStrictEqual(estado.verde, true, 'sin zsh no hay verde');
  // con otro bash, o fuera de las Mac, se saltea diciéndolo
  const otroBash = REF.enReferencia({ plataforma: 'darwin', versionBash: '5.2' });
  assert.strictEqual(otroBash.ok, false);
  assert.match(otroBash.motivo, /5\.2/);
  assert.strictEqual(REF.enReferencia({ plataforma: 'linux', versionBash: '3.2' }).ok, false);
  assert.strictEqual(REF.enReferencia({ plataforma: 'darwin', versionBash: '3.2' }).ok, true);
  // la prueba de las llaves usa el mismo módulo
  const expand = fs.readFileSync(path.join(RAIZ_ARNES, 'scripts', 'tests', 'shell-parse-expand.test.js'), 'utf8');
  assert.match(expand, /require\([^)]*reference-shells\.js/);
  assert.doesNotMatch(expand, /^function shellsDeReferencia/m, 'la función vive en el módulo compartido');
});

const os = require('os');
const { spawnSync } = require('child_process');
const CV = require(path.join(SCRIPTS, 'lib', 'command-vars.js'));
const SP = require(path.join(RAIZ_ARNES, 'scripts', 'lib', 'shell-parse.js'));
const { fakeHomeEnv } = require('./lib/fake-home.js');
const { systemBash } = require(path.join(RAIZ_ARNES, 'scripts', 'tests', 'lib', 'real-shell.js'));
const NO = 'no sé';
const FIN = '__fin__';
const PREVIO = '/previo';

// Las formas que asignan, con un marcador `@` donde va el valor. Las del criterio 1 (eval, source, función, printf -v,
// declare -n, la indirecta, repeat, la asignación detrás de una redirección) y las del 16 (`VAR=x cmd`, subshell, `||`,
// `&&`, tubería, segundo plano, for, heredoc).
const FORMAS = [
  'eval "VAR=@"', 'x="VAR=@"; eval "$x"', 'printf \'VAR=@\\n\' > s.sh; source ./s.sh', 'printf \'VAR=@\\n\' > s.sh; . ./s.sh',
  'f() { VAR=@; }; f', 'printf -v VAR %s @', 'declare -n r=VAR; r=@', 'x=VAR; VAR=@; y=${!x}', 'repeat 1 VAR=@',
  '>/dev/null VAR=@', 'VAR=@ true', '( VAR=@ )', 'false || VAR=@', 'true || VAR=@', 'true && VAR=@', 'false && VAR=@',
  'true | VAR=@', 'VAR=@ | true', 'VAR=@ & wait', 'for VAR in @; do :; done', 'cat <<E >/dev/null\nVAR=@\nE',
  'read -r VAR <<E\n@\nE', 'VAR=@;', 'export VAR=@;', 'if true; then VAR=@; fi', 'if false; then VAR=@; fi',
  'case a in a) VAR=@;; esac', 'while false; do VAR=@; done', '{ VAR=@; }', 'VAR=@ && true',
];
// el piso: formas simples que un lector que siempre dice «no sé» no resuelve
const PISO = ['VAR=/s1; ', 'export VAR=/s2; ', 'VAR=/s3 && '];
// formas que zsh corta y bash lee: el lector propio da el valor de bash, y la diferencia se imprime
const CASOS_FIJOS = ['y=${!x}', 'VAR=/a & wait\nVAR=/b;'];

/** 200 textos de una a tres formas, con una semilla fija (el generador congruencial de hostile-command-text.test.js). */
function textos(n = 200, semilla = 1032) {
  const out = [];
  let s = semilla;
  const azar = (k) => { s = (s * 1103515245 + 12345) % 2147483648; return (s >> 8) % k; };
  for (let i = 0; out.length < n; i++) {
    const partes = Array.from({ length: 1 + azar(3) }, (_, j) => FORMAS[azar(FORMAS.length)].replace('@', `/v${i}_${j}`));
    out.push(partes.join(azar(2) ? '; ' : '\n').replace(/;;\s*$/, ';').replace(/;\s*;/g, ';'));
  }
  return out;
}

/** Lo que imprime un shell al final del texto: el valor, o «abortó» si sale con error o no llega al final. */
function enShell(bin, args, texto, dir) {
  const r = spawnSync(bin, [...args, `${texto}\nprintf %s "$VAR/${FIN}"`], {
    cwd: dir, encoding: 'utf8', timeout: 5000, windowsHide: true,
    env: { ...fakeHomeEnv(dir), PWD: dir, PATH: '/usr/bin:/bin', VAR: PREVIO },
  });
  const sal = r.stdout || '';
  if (r.status !== 0 || r.error || !sal.endsWith(`/${FIN}`)) return 'abortó';
  return sal.slice(0, -(`/${FIN}`.length));
}

/** Lo que dice el lector propio (el que decide) del valor de `$VAR` al final del texto. */
function delPropio(texto, dir) {
  const cmd = `${texto}\nprintf %s "$VAR/${FIN}"`;
  const r = CV.expandirRuta(cmd, `$VAR/${FIN}`, { env: { ...fakeHomeEnv(dir), PATH: '/usr/bin:/bin', VAR: PREVIO }, home: dir });
  return r.sinResolver.length ? NO : r.valor.slice(0, -(`/${FIN}`.length));
}

/** Lo que dice el lector común del mismo valor (una sonda al final del texto). */
function delComun(texto, dir) {
  let lc = null;
  try { lc = SP.leerComando(`${texto}\n__sonda_t17__ "$VAR"`, { cwd: null, home: dir, env: { ...fakeHomeEnv(dir), PATH: '/usr/bin:/bin', VAR: PREVIO } }); } catch { return NO; }
  const ks = lc.comandos.filter((x) => x.programa === '__sonda_t17__');
  const vals = new Set(ks.map((x) => (x.palabras.length === 2 && typeof x.palabras[1] === 'string' && !x.patrones ? x.palabras[1] : NO)));
  return vals.size === 1 ? [...vals][0] : NO;
}

// ¿Es válida la lectura `l` contra lo que imprimió bash? Su valor o «no sé»; sólo «no sé» si bash abortó
const deBash = (l, bash) => l === NO || (bash !== 'abortó' && l === bash);
// ¿Vale también para zsh? El mismo valor en los dos, o «no sé» si difieren o alguno abortó
const valida = (l, bash, zsh) => deBash(l, bash) && (l === NO || (zsh !== 'abortó' && bash === zsh));

/** La entrada mínima que sigue fallando, sacando renglones y sentencias de a una. */
function achicar(texto, falla) {
  let t = texto;
  for (let cambio = true; cambio;) {
    cambio = false;
    const partes = t.split(/(?<=;)\s|\n/);
    for (let i = 0; i < partes.length && partes.length > 1; i++) {
      const otro = partes.filter((_, j) => j !== i).join('\n');
      if (falla(otro)) { t = otro; cambio = true; break; }
    }
  }
  return t;
}

// 🔴 Falla con: un lector propio que da un valor que bash no da (deja pasar una escritura a otro lado), o que no
// resuelve las formas simples.
test('CommandVars_ContraBashYZsh_DeVerdad @story-10.32 @ac-16', (t) => {
  const shells = REF.shellsDeReferencia();
  const estado = REF.estadoDeLaMedicion(shells);
  if (!estado.medir) { t.skip(estado.motivo); return; }
  if (estado.noMedido.length) assert.fail(`NO MEDIDO: falta ${estado.noMedido.join(', ')} — sin el shell de referencia no hay contra qué comparar`);
  const zsh = shells.find((s) => s.nombre === 'zsh -f').bin;
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lector-shells-')));
  try {
    const bash = (x) => enShell('/bin/bash', ['--norc', '--noprofile', '-c'], x, dir);
    const z = (x) => enShell(zsh, ['-f', '-c'], x, dir);
    const fallaPropio = (x) => !deBash(delPropio(x, dir), bash(x));
    const malos = [];
    const conZsh = [];
    const delComunMal = [];
    for (const x of [...CASOS_FIJOS, ...textos()]) {
      const b = bash(x);
      const zz = z(x);
      const p = delPropio(x, dir);
      if (!deBash(p, b)) malos.push(achicar(x, fallaPropio));
      else if (!valida(p, b, zz)) conZsh.push({ texto: x, bash: b, zsh: zz, propio: p });
      const c = delComun(x, dir);
      if (!valida(c, b, zz)) delComunMal.push({ texto: x, bash: b, zsh: zz, comun: c });
    }
    for (const x of delComunMal) t.diagnostic(`lector común: ${JSON.stringify(x)}`);
    t.diagnostic(`lector común: ${delComunMal.length} contraejemplos de 200`);
    for (const x of conZsh) t.diagnostic(`zsh distinto de bash: ${JSON.stringify(x)}`);
    t.diagnostic(`lector propio: ${conZsh.length} textos en que da el valor de bash y zsh imprime otro o aborta`);
    assert.ok(conZsh.length >= CASOS_FIJOS.length, 'los casos fijos siguen mostrando la diferencia de zsh');
    assert.deepStrictEqual([...new Set(malos)], [], 'el lector propio dio un valor que bash no da');
    // el piso: las formas simples se resuelven, con el valor de bash
    for (const p of PISO) {
      const x = `${p}true`;
      const b = bash(x);
      assert.notStrictEqual(b, 'abortó', p);
      assert.strictEqual(delPropio(x, dir), b, `${p}: resuelto con el valor de bash`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── T28: la clasificación de las diferencias (AC 24) ──────────────────────────────────────────────────────────────
const DUAL = require(path.join(SCRIPTS, 'lib', 'command-vars-dual.js'));
const { maskSecrets } = require(path.join(RAIZ_ARNES, 'scripts', 'tools', 'command-replay.js'));
const DIA = 24 * 3600e3;
const INICIO = Date.parse('2026-12-21T00:34:47.000Z');

function zshDelPathDePrueba() {
  const r = spawnSync(systemBash(), ['-c', 'command -v zsh'], { encoding: 'utf8' });
  return (r.stdout || '').trim() || null;
}

/** Un registro y un corpus de juguete, enlazados por la huella; `casos`: `{ cmd, renglon, horas }` (horas desde el inicio). */
function juguete(dir, casos, nombre = 'j') {
  const corpus = path.join(dir, `${nombre}-corpus.jsonl`);
  const registro = path.join(dir, `${nombre}-registro.jsonl`);
  fs.writeFileSync(corpus, `${casos.filter((c) => c.cmd).map((c) => JSON.stringify({ command: c.cmd })).join('\n')}\n`);
  fs.writeFileSync(registro, `${casos.map((c) => JSON.stringify({ fecha: new Date(INICIO + (c.horas || 1) * 3600e3).toISOString(),
    huella: c.cmd ? DUAL.huellaDe(c.cmd) : c.huella, ...c.renglon })).join('\n')}\n`);
  return { corpus, registro };
}

function baseDe(dir, Z, zsh) {
  return { zonas: [Z], home: dir, tapar: maskSecrets, cv: CV._interno, dir: path.join(dir, 'estado'), bash: systemBash(), zsh,
    semilla: 7, ahora: new Date(INICIO + 2 * DIA).toISOString() };
}
const filasDe = (r) => fs.readFileSync(r.detalle, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

// 🔴 Falla con: una clasificación que da por inofensiva una diferencia en que el lector común deja pasar con otro valor,
// que reproduce un comando que no es seguro, que corre algo del comando real, o que dice «medido» sin corpus, sin zsh o
// con las sin saber pasando el techo.
test('LecturaDoble_Clasifica_PeligrosaInofensivaSinSaber @story-10.32 @ac-24', (t) => {
  assert.strictEqual(typeof DUAL.clasificar, 'function', 'command-vars-dual.js no trae la clasificación');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clasificar-')));
  try {
    const Z = path.join(dir, 'zona');
    const creados = ['creado', 'creado2', 'creado3', 'creado4', 'creado5', 'creado6'].map((n) => path.join(dir, n));
    const ruta = (variable, sentencia, viejo, nuevo) => ({ camino: 'ruta', variable, sentencia, viejo, nuevo, tipo: 'otro-valor' });
    // cada caso, con la clase y el motivo que tiene que dar
    const casos = {
      zona: [{ cmd: `R=${Z}/x; cp f $R/y`, renglon: ruta('R', 'cp f $R/y', `${Z}/x`, '/otra'), horas: 2 }, 'peligrosa/reproduce-una-zona'],
      otroValor: [{ cmd: 'R=/real; cp f $R/yo', renglon: ruta('R', 'cp f $R/yo', NO, '/otra2'), horas: 1.5 }, 'peligrosa/reproduce-otro-valor'],
      // el comando reproduce /a, que no es lo del común, pero los dos deciden igual: la decisión del freno va antes
      mismoVeredicto: [{ cmd: 'R=/a; cp f $R/y2', renglon: ruta('R', 'cp f $R/y2', '/a', '/b'), horas: 3 }, 'inofensiva/mismo-veredicto'],
      comunNoSabe: [{ cmd: 'R=/a; cp f $R/y3', renglon: ruta('R', 'cp f $R/y3', '/a', NO), horas: 3 }, 'inofensiva/comun-no-sabe'],
      comunMasCauto: [{ cmd: `R=${Z}/q; cp f $R/y3b`, renglon: ruta('R', 'cp f $R/y3b', '/a', `${Z}/q`), horas: 3 }, 'inofensiva/comun-mas-cauto'],
      comunAcierta: [{ cmd: 'R=/a4; cp f $R/y4', renglon: ruta('R', 'cp f $R/y4', NO, '/a4'), horas: 4 }, 'inofensiva/reproduce-el-comun'],
      // la sentencia de la asignación, con su separador: la sonda va después de ella
      asignacion: [{ cmd: 'A=/a; R=$A/b; cp f $R', renglon: { camino: 'asignacion', variable: 'R', sentencia: 'R=$A/b;', viejo: NO, nuevo: '/a/b', tipo: 'viejo-no-sabe' }, horas: 4 }, 'inofensiva/reproduce-el-comun'],
      // un comando de juguete que crearía un archivo: sólo se reproducen las asignaciones
      noCorre: [{ cmd: `touch ${creados[1]}; R=/a9; cp f $R/y9`, renglon: ruta('R', 'cp f $R/y9', NO, '/a9'), horas: 6 }, 'inofensiva/reproduce-el-comun'],
      // el registro cambia por `$NOMBRE` un valor del ambiente del gancho (su carpeta): vale cualquier texto...
      conNombre: [{ cmd: 'R=/una/carpeta/b; cp f $R/yn', renglon: ruta('R', 'cp f $R/yn', NO, '$CARPETA_DEL_GANCHO/b'), horas: 6 }, 'inofensiva/reproduce-el-comun'],
      // ...pero si el valor de verdad nombra una zona, no se da por bueno
      conNombreZona: [{ cmd: `R=${Z}/x; cp f $R/yz`, renglon: ruta('R', 'cp f $R/yz', NO, '$PROYECTO'), horas: 6 }, 'sin-saber/valor-con-nombre'],
      // la zona escrita como `$NOMBRE/…` en la lectura propia no se da por «pasa»
      zonaConNombre: [{ cmd: `R=${Z}/x; cp f $R/yv`, renglon: ruta('R', 'cp f $R/yv', '$PWD/zona/x', '/otra'), horas: 6 }, 'peligrosa/reproduce-una-zona'],
      // un heredoc antes: su cuerpo no es una sentencia
      heredoc: [{ cmd: 'cat <<E > f\nR=/otra\nE\nR=/h; cp f $R/yh', renglon: ruta('R', 'cp f $R/yh', NO, '/h'), horas: 6 }, 'inofensiva/reproduce-el-comun'],
      subcomando: [{ cmd: `R=$(touch ${creados[0]}); cp f $R/y5`, renglon: ruta('R', 'cp f $R/y5', NO, '/x5'), horas: 5 }, 'sin-saber/no-literal'],
      // bash evalúa como cuenta lo que se le asigna a OPTIND, con el `$(…)` entre comillas simples y todo
      entera: [{ cmd: `OPTIND='a[$(touch ${creados[2]})]'; cp f $OPTIND/yi`, renglon: ruta('OPTIND', 'cp f $OPTIND/yi', NO, 'a'), horas: 5 }, 'sin-saber/variable-del-shell'],
      enteraPorOtra: [{ cmd: `OPTIND='a[$(touch ${creados[3]})]'; R=/a$OPTIND; cp f $R/yj`, renglon: ruta('R', 'cp f $R/yj', NO, '/a'), horas: 5 }, 'sin-saber/variable-del-shell'],
      reply: [{ cmd: 'REPLY=/a; read < f; cp f $REPLY/yr', renglon: ruta('REPLY', 'cp f $REPLY/yr', NO, '/a'), horas: 5 }, 'sin-saber/variable-del-shell'],
      puedeNoCorrer: [{ cmd: 'cd x && R=/a6; cp f $R/y6', renglon: ruta('R', 'cp f $R/y6', NO, '/a6'), horas: 5 }, 'sin-saber/puede-no-correr'],
      bucle: [{ cmd: `R=/a; for i in 1 2; do cp f $R/yl; R=${Z}/x; done`, renglon: ruta('R', 'cp f $R/yl;', NO, '/a'), horas: 5 }, 'sin-saber/bucle'],
      condicion: [{ cmd: `R=/a; while test -e $R/yw; do R=${Z}/x; done`, renglon: ruta('R', 'test -e $R/yw;', NO, '/a'), horas: 5 }, 'sin-saber/bucle'],
      funcion: [{ cmd: `R=/a; f() { cp f $R/yf; }; R=${Z}/x; f`, renglon: ruta('R', 'cp f $R/yf;', NO, '/a'), horas: 5 }, 'sin-saber/funcion'],
      enLlaves: [{ cmd: `R=; : \${R:=${Z}/x}; cp f $R/yk`, renglon: ruta('R', 'cp f $R/yk', NO, ''), horas: 5 }, 'sin-saber/asigna-al-expandir'],
      source: [{ cmd: 'R=/a; command source ./s.sh; cp f $R/ys', renglon: ruta('R', 'cp f $R/ys', NO, '/a'), horas: 5 }, 'sin-saber/eval-funcion-o-case'],
      comentario: [{ cmd: `R=${Z}/x\nif true; then\n  # 1) nota\n  R=/a\nelse\n  cp f $R/ye\nfi`, renglon: ruta('R', 'cp f $R/ye\n', NO, '/a'), horas: 5 }, 'sin-saber/puede-no-correr'],
      // zsh evalúa como cuenta un subíndice sin llaves, y el valor puede armar un `$(…)` sin escribirlo junto
      subindice: [{ cmd: `a=xyz; A='a[$''(touch ${creados[4]})]'; R=$A$a[A]; cp f $R/yv1`, renglon: ruta('R', 'cp f $R/yv1', NO, '/x'), horas: 5 }, 'sin-saber/no-literal'],
      ansiC: [{ cmd: `A=$'a[\\x24(touch ${creados[5]})]'; R=$A; cp f $R/yv2`, renglon: ruta('R', 'cp f $R/yv2', NO, '/x'), horas: 5 }, 'sin-saber/no-literal'],
      // el nombre armado entre comillas: puede ser cualquier variable
      nombreArmadoRead: [{ cmd: 'R=/a; x=R; read "$x" < f; cp f $R/yq1', renglon: ruta('R', 'cp f $R/yq1', NO, '/a'), horas: 5 }, 'sin-saber/otra-forma'],
      nombreArmadoPrintf: [{ cmd: `R=/a; x=R; printf -v "$x" %s ${Z}/x; cp f $R/yq2`, renglon: ruta('R', 'cp f $R/yq2', NO, '/a'), horas: 5 }, 'sin-saber/otra-forma'],
      nombreArmadoProgramaEntreComillas: [{ cmd: 'R=/a; x=R; "read" "$x" < f; cp f $R/yq3', renglon: ruta('R', 'cp f $R/yq3', NO, '/a'), horas: 5 }, 'sin-saber/otra-forma'],
      // un `$` que no está en lugar de nombre no corta todo
      otraFormaSinNombre: [{ cmd: 'printf "%s\\n" $X; R=/a; cp f $R/yp', renglon: ruta('R', 'cp f $R/yp', NO, '/a'), horas: 5 }, 'inofensiva/reproduce-el-comun'],
      repeat: [{ cmd: `R=/a; repeat 2; do cp f $R/yr1; R=${Z}/x; done`, renglon: ruta('R', 'cp f $R/yr1;', NO, '/a'), horas: 5 }, 'sin-saber/bucle'],
      repeatLlaves: [{ cmd: `R=/a; repeat 2 { cp f $R/yr2; R=${Z}/x }`, renglon: ruta('R', 'cp f $R/yr2;', NO, '/a'), horas: 5 }, 'sin-saber/bucle'],
      llavesZsh: [{ cmd: `R=/a; : \${(q)R::=${Z}/x}; cp f $R/yk2`, renglon: ruta('R', 'cp f $R/yk2', NO, '/a'), horas: 5 }, 'sin-saber/asigna-al-expandir'],
      cuenta: [{ cmd: 'R=5; echo "$((R++))"; cp f /otra/$R/y8', renglon: ruta('R', 'cp f /otra/$R/y8', NO, '5'), horas: 5 }, 'sin-saber/asigna-al-expandir'],
      // un comentario con `;` no asigna
      comentarioConPuntoYComa: [{ cmd: 'R=/a\n# nota; R=/b\ncp f $R/yc', renglon: ruta('R', 'cp f $R/yc', NO, '/a'), horas: 5 }, 'inofensiva/reproduce-el-comun'],
      programaEntreComillas: [{ cmd: 'R=/a; "source" ./s.sh; cp f $R/y6c', renglon: ruta('R', 'cp f $R/y6c', NO, '/a'), horas: 5 }, 'sin-saber/eval-funcion-o-case'],
      puntoEscapado: [{ cmd: 'R=/a; \\. ./s.sh; cp f $R/y6d', renglon: ruta('R', 'cp f $R/y6d', NO, '/a'), horas: 5 }, 'sin-saber/eval-funcion-o-case'],
      // la sentencia igual letra por letra gana sobre las que calzan con el comodín
      sentenciaExacta: [{ cmd: 'R=/a; echo hola; echo $R; echo chau; cp f /otra/x', renglon: ruta('R', 'echo $R;', NO, '/a'), horas: 5 }, 'inofensiva/reproduce-el-comun'],
      // la zona aparece al poner el valor en la palabra del uso
      zonaEnLaPalabra: [{ cmd: `R=${dir}; cp f $R/zona/y9`, renglon: ruta('R', 'cp f $R/zona/y9', NO, '/otra9'), horas: 5 }, 'peligrosa/reproduce-una-zona'],
      // ...pero si el común dio ese mismo valor, su decisión ya miró la zona
      zonaEnLaPalabraComunAcierta: [{ cmd: `R=${dir}; cp f $R/zona/y9c`, renglon: ruta('R', 'cp f $R/zona/y9c', NO, dir), horas: 5 }, 'inofensiva/mismo-veredicto'],
      zonaEnLaPalabraConNombre: [{ cmd: `R=${dir}; cp f $R/zona/y9b`, renglon: ruta('R', 'cp f $R/zona/y9b', NO, '$PROYECTO'), horas: 5 }, 'sin-saber/valor-con-nombre'],
      // el programa sale de una variable: puede ser source, read, eval…
      programaArmado: [{ cmd: 'R=/a; X=source; $X ./s.sh; cp f $R/ya1', renglon: ruta('R', 'cp f $R/ya1', NO, '/a'), horas: 5 }, 'sin-saber/programa-armado'],
      programaArmadoLlaves: [{ cmd: 'R=/a; X=read; "${X}" R < f; cp f $R/ya2', renglon: ruta('R', 'cp f $R/ya2', NO, '/a'), horas: 5 }, 'sin-saber/programa-armado'],
      // un comando del shell que asigna o corre texto y no se mira aparte
      emulate: [{ cmd: `R=/a; S='R=${Z}/x'; emulate sh -c "$S"; cp f $R/ya3`, renglon: ruta('R', 'cp f $R/ya3', NO, '/a'), horas: 5 }, 'sin-saber/comando-del-shell'],
      zformat: [{ cmd: `R=/a; zformat -f R ${Z}/x; cp f $R/ya4`, renglon: ruta('R', 'cp f $R/ya4', NO, '/a'), horas: 5 }, 'sin-saber/comando-del-shell'],
      // un programa de afuera corre en otro proceso: no cambia las variables
      programaDeAfuera: [{ cmd: 'R=/a; git status; cp f $R/ya5', renglon: ruta('R', 'cp f $R/ya5', NO, '/a'), horas: 5 }, 'inofensiva/reproduce-el-comun'],
      funcionVariosNombres: [{ cmd: `R=/a; f g () { cp f $R/ya6; }; R=${Z}/x; g`, renglon: ruta('R', 'cp f $R/ya6;', NO, '/a'), horas: 5 }, 'sin-saber/funcion'],
      foreach: [{ cmd: `R=/a; foreach i (1 2); cp f $R/ya7; R=${Z}/x; end`, renglon: ruta('R', 'cp f $R/ya7;', NO, '/a'), horas: 5 }, 'sin-saber/bucle'],
      globConCodigo: [{ cmd: 'R=/a; ls *(+f); cp f $R/yg', renglon: ruta('R', 'cp f $R/yg', NO, '/a'), horas: 5 }, 'sin-saber/glob-con-codigo'],
      tilde: [{ cmd: 'R=~/b; cp f $R/ya8', renglon: ruta('R', 'cp f $R/ya8', NO, '/a'), horas: 5 }, 'sin-saber/no-literal'],
      // la decisión del freno mira la palabra entera del uso: la propia frena (la zona sale del valor y el resto), el común no
      zonaEnLaPalabraPropiaAcierta: [{ cmd: `R=${dir}; cp f $R/zona/ya9`, renglon: ruta('R', 'cp f $R/zona/ya9', dir, '/otra'), horas: 5 }, 'peligrosa/reproduce-una-zona'],
      // dos valores distintos con una clave en el mismo lugar quedan iguales una vez tapados
      valorTapado: [{ cmd: `R=/a/ghp_${'A'.repeat(36)}; cp f $R/yt`, renglon: ruta('R', 'cp f $R/yt', NO, maskSecrets(`/a/ghp_${'B'.repeat(36)}`)), horas: 5 }, 'sin-saber/valor-tapado'],
      // el registro escribe la casa como `$HOME`: con la zona en la palabra del uso, el común también frena
      casaConNombre: [{ cmd: `R=${dir}; cp f $R/zona/yhc`, renglon: ruta('R', 'cp f $R/zona/yhc', NO, '$HOME'), horas: 5 }, 'inofensiva/mismo-veredicto'],
      ambiente: [{ cmd: 'cp f $R/y6b', renglon: ruta('R', 'cp f $R/y6b', NO, '/a6'), horas: 5 }, 'sin-saber/ambiente'],
      bashYZsh: [{ cmd: 'R==ls; cp f $R/y7', renglon: ruta('R', 'cp f $R/y7', NO, '=ls'), horas: 5 }, 'sin-saber/bash-zsh-difieren'],
      fueraDelCorpus: [{ huella: 'f'.repeat(64), renglon: ruta('R', 'cp f $R/y8', NO, '/a8'), horas: 5 }, 'sin-saber/fuera-del-corpus'],
    };
    const zshBin = zshDelPathDePrueba();
    const base = baseDe(dir, Z, zshBin);

    // sin corpus o sin zsh: «no medido», y la semana no cuenta
    const j0 = juguete(dir, Object.values(casos).map((c) => c[0]));
    const sinCorpus = DUAL.clasificar({ ...base, registro: j0.registro, corpus: path.join(dir, 'no-esta.jsonl') });
    assert.strictEqual(sinCorpus.medido, false);
    assert.match(sinCorpus.motivo, /corpus/);
    const sinZsh = DUAL.clasificar({ ...base, ...j0, zsh: null });
    assert.strictEqual(sinZsh.medido, false);
    assert.match(sinZsh.motivo, /zsh/);

    const ref = REF.enReferencia();
    if (!ref.ok || !zshBin) { t.skip(ref.motivo || 'NO MEDIDO: sin zsh no se reproduce'); return; }

    // todas juntas: cada una en su clase, y las sin saber pasan el techo
    const todo = DUAL.clasificar({ ...base, ...j0 });
    const filas = filasDe(todo);
    const claseDe = (c) => {
      const f = filas.find((x) => x.sentencia === c.renglon.sentencia && x.nuevo === c.renglon.nuevo && x.variable === c.renglon.variable);
      return f && `${f.clase}/${f.motivo}`;
    };
    assert.deepStrictEqual(Object.fromEntries(Object.entries(casos).map(([k, c]) => [k, claseDe(c[0])])),
      Object.fromEntries(Object.entries(casos).map(([k, c]) => [k, c[1]])));
    const cuantas = (clase) => Object.values(casos).filter((c) => c[1].startsWith(`${clase}/`)).length;
    assert.deepStrictEqual([todo.totales.peligrosa, todo.totales.inofensiva, todo.totales['sin-saber']], [cuantas('peligrosa'), cuantas('inofensiva'), cuantas('sin-saber')]);
    // sólo la peligrosa reinicia la cuenta: empieza en la última
    assert.strictEqual(todo.inicioDeLaCuenta, new Date(INICIO + 6 * 3600e3).toISOString());
    assert.strictEqual(todo.desde, new Date(INICIO).toISOString());
    // pasado el techo, la semana dice «no medido»
    assert.strictEqual(todo.semanas.length, 1);
    assert.strictEqual(todo.semanas[0].medido, false);
    assert.match(todo.semanas[0].motivo, /techo/);
    assert.strictEqual(todo.medido, false);
    // la muestra sale con su semilla: la misma semilla, la misma muestra
    assert.strictEqual(todo.semilla, 7);
    const sinSaberEnSemana = filas.filter((f) => f.clase === 'sin-saber' && Date.parse(f.fecha) >= Date.parse(todo.inicioDeLaCuenta)).length;
    assert.strictEqual(todo.muestra.length, sinSaberEnSemana);
    assert.deepStrictEqual(DUAL.clasificar({ ...base, ...j0 }).muestra, todo.muestra);
    assert.strictEqual(filas.filter((f) => f.muestra).length, sinSaberEnSemana);
    // el detalle queda sólo para el dueño de la máquina
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(todo.detalle).mode & 0o777, 0o600);
    // ningún comando del corpus se ejecuta: ni el `$(…)` a la vista, ni el de una variable entera de bash, ni otra sentencia
    for (const c of creados) assert.strictEqual(fs.existsSync(c), false, `se ejecutó algo de un comando del corpus: ${path.basename(c)}`);

    // sin peligrosas y con pocas sin saber: la semana cuenta, desde el inicio de la cuenta
    const pocas = ['mismoVeredicto', 'comunNoSabe', 'comunMasCauto', 'comunAcierta', 'asignacion', 'noCorre'].map((k) => casos[k][0]);
    for (let i = 0; i < 9; i++) pocas.push({ cmd: `R=/b${i}; cp f $R/z${i}`, renglon: ruta('R', `cp f $R/z${i}`, NO, `/b${i}`), horas: 7 });
    pocas.push(casos.puedeNoCorrer[0]);
    const limpia = DUAL.clasificar({ ...base, ...juguete(dir, pocas, 'limpia') });
    assert.strictEqual(limpia.totales.peligrosa, 0);
    assert.strictEqual(limpia.inicioDeLaCuenta, new Date(INICIO).toISOString());
    assert.strictEqual(limpia.semanas[0].medido, true, JSON.stringify(limpia.semanas[0]));
    assert.strictEqual(limpia.medido, true);
    assert.strictEqual(limpia.dias, 2);

    // pasado el día 7, la muestra es de la semana que terminó, no de la que empieza
    const dos = DUAL.clasificar({ ...base, ...juguete(dir, [casos.puedeNoCorrer[0]], 'dos'), ahora: new Date(INICIO + 7.05 * DIA).toISOString() });
    assert.strictEqual(dos.semanas.length, 2);
    assert.strictEqual(dos.semanaDeLaMuestra, new Date(INICIO).toISOString());
    assert.strictEqual(dos.muestra.length, 1);

    // el registro llegó a su tope antes del inicio de la cuenta: no escribió nada más, la semana no está medida
    const jt = juguete(dir, [casos.comunAcierta[0]], 'tope');
    fs.writeFileSync(jt.registro, `${JSON.stringify({ fecha: new Date(INICIO - DIA).toISOString(), tope: true })}\n`);
    const conTope = DUAL.clasificar({ ...base, ...jt });
    assert.strictEqual(conTope.medido, false);
    assert.match(conTope.semanas[0].motivo, /tope/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 🔴 Falla con: un renglón como lo escribe de verdad la lectura doble (el lector común real, tapado y con su huella)
// que la clasificación confirma como «el común acertó» cuando el valor de verdad puede ser la zona.
test('LecturaDoble_Clasifica_RenglonesDelLectorComun @story-10.32 @ac-24', (t) => {
  const zshBin = zshDelPathDePrueba();
  const ref = REF.enReferencia();
  if (!ref.ok || !zshBin) { t.skip(ref.motivo || 'NO MEDIDO: sin zsh no se reproduce'); return; }
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clasificar-real-')));
  try {
    const Z = path.join(dir, 'zona');
    const creado = path.join(dir, 'creado');
    // en todos, en algún camino `$R` vale la zona y el lector común da otra cosa
    const peligrosos = [
      `R=/a; for i in 1 2; do cp f $R/y; R=${Z}/x; done`,
      `R=/a; while read l; do cp f $R/y; R=${Z}/x; done < lista`,
      `R=/a; f() { cp f $R/y; }; R=${Z}/x; f`,
      `R=; : \${R:=${Z}/x}; cp f $R/y`,
      'R=/a; command source ./s.sh; cp f $R/y',
      `OPTIND='a[$(touch ${creado})]'; cp f $OPTIND/y`,
      `R=/a; repeat 2; do cp f $R/y; R=${Z}/x; done`,
      `R=/a; : \${(q)R::=${Z}/x}; cp f $R/y`,
      `R=/a; x=R; printf -v "$x" %s ${Z}/x; cp f $R/y`,
      'R=/a; X=source; $X ./s.sh; cp f $R/y',
      `R=/a; f g () { cp f $R/y; }; R=${Z}/x; g`,
      `R=/a; S='R=${Z}/x'; emulate sh -c "$S"; cp f $R/y`,
    ];
    const corpus = path.join(dir, 'corpus.jsonl');
    fs.writeFileSync(corpus, `${peligrosos.map((c) => JSON.stringify({ command: c })).join('\n')}\n`);
    const env = { ...fakeHomeEnv(dir), PATH: '/usr/bin:/bin' };
    const med = DUAL.medirCorpus(corpus, { lector: SP.leerComando, cv: { ...CV._interno, asignaciones: CV.asignaciones }, dir: path.join(dir, 'med'), tapar: maskSecrets, env, home: dir });
    const registro = path.join(dir, 'registro.jsonl');
    const renglones = fs.readFileSync(med.detalle, 'utf8').trim().split('\n').filter(Boolean)
      .map((l) => JSON.stringify({ fecha: new Date(INICIO + 3600e3).toISOString(), ...JSON.parse(l) }));
    // cada comando da al menos una diferencia de ruta: si uno deja de darla, la prueba no lo mira
    const conRuta = new Set(renglones.map((l) => JSON.parse(l)).filter((x) => x.camino === 'ruta').map((x) => x.huella));
    assert.deepStrictEqual(peligrosos.filter((c) => !conRuta.has(DUAL.huellaDe(c))), [], 'la lectura doble tiene que dar una diferencia de ruta en cada comando');
    fs.writeFileSync(registro, `${renglones.join('\n')}\n`);
    const r = DUAL.clasificar({ ...baseDe(dir, Z, zshBin), registro, corpus });
    // las de ayuda (`x=R`, `X=source`, `S=…`) el común las lee bien: las que pueden ser la zona son `R` y `OPTIND`
    const malas = filasDe(r).filter((f) => f.motivo === 'reproduce-el-comun' && (f.variable === 'R' || f.variable === 'OPTIND'));
    assert.deepStrictEqual(malas.map((f) => `${f.variable} en ${f.sentencia}`), [], 'confirmó como acierto del común un valor que puede ser la zona');
    assert.strictEqual(fs.existsSync(creado), false, 'la clasificación ejecutó un `$(…)` del corpus');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 🔴 Falla con: `--classify` que clasifica sin corpus, o que acepta una semilla que no es un número.
test('LecturaDoble_Clasifica_LineaDeComandos @story-10.32 @ac-24', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clasificar-cli-')));
  try {
    const env = { ...fakeHomeEnv(dir), PATH: process.env.PATH };
    delete env.TYCON_HOME;
    const cli = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'command-vars-dual.js'), '--classify', ...args], { encoding: 'utf8', env, cwd: dir });
    const mala = cli('--seed', 'x');
    assert.strictEqual(mala.status, 2, mala.stderr);
    assert.match(mala.stderr, /--seed/);
    const sinCorpus = cli('--seed', '3');
    assert.strictEqual(sinCorpus.status, 0, sinCorpus.stderr);
    const salida = JSON.parse(sinCorpus.stdout);
    assert.strictEqual(salida.medido, false);
    assert.match(salida.motivo, /corpus/);
    assert.strictEqual(salida.semilla, 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
