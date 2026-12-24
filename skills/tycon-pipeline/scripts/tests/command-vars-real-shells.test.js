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
