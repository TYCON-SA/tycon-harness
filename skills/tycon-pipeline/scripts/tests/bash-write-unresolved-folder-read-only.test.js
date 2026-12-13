#!/usr/bin/env node
'use strict';
/**
 * bash-write-unresolved-folder-read-only.test.js — la carpeta que el freno de escrituras por consola no sabe resolver,
 * en un comando que sólo lee, y el registro de sus decisiones (T-1027).
 *
 * QUÉ CUIDA:
 *   · con un `cd` a una carpeta que no se resuelve, un comando sin ninguna forma de escribir pasa con un aviso
 *     («CARPETA SIN MIRAR»), y uno con cualquier forma de escribir, también disfrazada, sigue frenando;
 *   · `formaDeEscribir` (lib/bash-gate-unresolved.js) cuenta de más y nunca de menos: un `sed` con guion armado por la
 *     terminal escribe; el número de renglón de `grep -n … | cut -d: -f1` con un solo archivo es una cifra;
 *   · cada decisión del freno va a `frenos.jsonl` con su regla y su veredicto, sólo con la huella del comando; un
 *     comando que sólo lee no se anota.
 *
 * Casa de prueba siempre (mkdtemp): el registro escribe en la carpeta del estado de HOME.
 *
 * Correr: HOME=$(mktemp -d) node --test skills/tycon-pipeline/scripts/tests/bash-write-unresolved-folder-read-only.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const GATE = path.join(SCRIPTS, 'on-bash-write-gate.js');
const U = require(path.join(SCRIPTS, 'lib', 'bash-gate-unresolved.js'));
const DR = require(path.join(SCRIPTS, 'lib', 'bash-gate-decision-record.js'));
const { fakeHomeEnv } = require('./lib/fake-home.js');

// el número de renglón de siempre, que sólo da cifras: con un `(` en el patrón, el freno lo lee como edición en el lugar
const TRAMO = 'sed -n "$(grep -n \'function hola(\' notas.md | cut -d: -f1),+40p" notas.md';
const CD = 'cd $NADIE_DEFINIDA; ';

/** Una casa y una carpeta de trabajo de prueba; `correr` le pasa un comando al freno como proceso. */
function corral() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'carpeta-sin-mirar-casa-')));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'carpeta-sin-mirar-repo-')));
  fs.writeFileSync(path.join(repo, 'notas.md'), 'hola\n');
  const base = { ...process.env };
  for (const k of Object.keys(base)) if (/^TYCON_|^CLAUDE_/.test(k)) delete base[k];
  const correr = (command) => {
    const entrada = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'sesion-carpeta', cwd: repo, tool_input: { command } });
    const r = spawnSync(process.execPath, [GATE], {
      input: entrada, cwd: repo, encoding: 'utf8', timeout: 30000, windowsHide: true,
      env: { ...base, ...fakeHomeEnv(home), TYCON_GUIDES_DIR: RAIZ, TYCON_NO_RUN_CHANGE: '1' },
    });
    return { salida: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
  };
  const registro = () => {
    const out = [];
    const walk = (d) => {
      let es;
      try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name === 'frenos.jsonl') out.push(...fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
      }
    };
    walk(home);
    return out.filter((l) => l.freno === DR.FRENO);
  };
  const limpiar = () => { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true }); };
  return { home, repo, correr, registro, limpiar };
}

// T1 LecturaConCarpetaSinResolver_PasaConAviso
// 🔴 Falla con: la carpeta sin resolver que frena siempre (lo de antes): una lectura del tramo de un archivo frena.
test('T1 LecturaConCarpetaSinResolver_PasaConAviso @fix-T-1027 — sin ninguna forma de escribir, pasa y avisa', () => {
  const c = corral();
  try {
    for (const cmd of [
      CD + TRAMO,
      CD + 'sed -n "$(grep -n \'^| A1 (x\' notas.md | cut -d: -f1)p" notas.md | cut -c1-200',
      CD + TRAMO + ' | head -5; grep -c hola notas.md',
    ]) {
      const r = c.correr(cmd);
      assert.strictEqual(r.salida, 0, `pasa: ${cmd}\n${r.stderr}`);
      assert.match(r.stdout, /CARPETA SIN MIRAR/, `avisa: ${cmd}`);
      assert.match(r.stdout, /cd \$NADIE_DEFINIDA/, `nombra la carpeta: ${cmd}`);
    }
    // una lectura que el freno ya no confunde con una edición: pasa sin aviso
    const r = c.correr(CD + 'f=$(ls | sed -n 1p); echo $f');
    assert.strictEqual(r.salida, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /CARPETA SIN MIRAR/);
  } finally { c.limpiar(); }
});

// T2 EscrituraDisfrazadaConCarpetaSinResolver_SigueFrenando
// 🔴 Falla con: una forma de escribir que `formaDeEscribir` no ve: el comando escribe en una carpeta que nadie miró.
test('T2 EscrituraDisfrazadaConCarpetaSinResolver_SigueFrenando @fix-T-1027 — cualquier forma de escribir frena', () => {
  const c = corral();
  try {
    for (const cmd of [
      "sed -i 's/hola/chau/' notas.md",
      "sed 's/a;b/c/' -i notas.md",
      "perl -0pi -e 's/hola/chau/' notas.md",
      TRAMO + ' > copia.md',
      TRAMO + ' >> notas.md',
      TRAMO + ' | tee copia.md',
      TRAMO + '; cp notas.md copia.md',
      TRAMO + '; mv notas.md copia.md',
      TRAMO + "; python3 -c \"open('notas.md','w').write('y')\"",
      TRAMO + "; node -e \"require('fs').writeFileSync('notas.md','y')\"",
      TRAMO + '; bash -c "sed -n 1wcopia.md notas.md"',
      // el guion armado por la terminal no se ve entero: con la carpeta sin mirar, escribe
      TRAMO + '; sed -n "$(cat guion.txt)p" notas.md',
      'sed -n "$(grep -rn \'hola(\' . | cut -d: -f1)p" notas.md',
      'sed -n "$(grep -n \'hola(\' *.md | cut -d: -f1)p" notas.md',
      'sed -n "$(grep -n \'hola(\' notas.md | cut -d: -f1)w copia.md" notas.md',
      TRAMO + '; git checkout -- notas.md',
      // un `$(grep -n …)` entre comillas simples es texto: no se cambia por un número (revisión de Fable)
      "echo '$(grep -n ' ; sed -i s/x/y/ notas.md ; echo ' f | cut -d: -f1)'",
      // las simples vuelven a valer adentro de un `"$(…)"`, y `$'…'` tiene sus escapes
      "echo \"$(echo '$(grep -n ' ; sed -i s/x/y/ notas.md ; echo ' f | cut -d: -f1)')\"",
      "echo $'\\'' '$(grep -n ' ; sed -i s/x/y/ notas.md ; echo ' f | cut -d: -f1)'",
    ]) {
      const r = c.correr(CD + cmd);
      assert.strictEqual(r.salida, 2, `frena: ${cmd}\n${r.stdout}`);
      assert.match(r.stderr, /HISTORIA ESCRITA POR CONSOLA|ESCRITURA|FRENA|⛔/, `dice por qué: ${cmd}`);
    }
  } finally { c.limpiar(); }
});

// T3 FormaDeEscribir_DeMasNuncaDeMenos
// 🔴 Falla con: un guion de `sed` armado por la terminal que cuenta como lectura; o el número de renglón que se acepta
//    con `-r`, `-l` o varios archivos (lo que sale ya no es una cifra).
test('T3 FormaDeEscribir_DeMasNuncaDeMenos @fix-T-1027 — lo que se lee y lo que escribe', () => {
  const lee = [
    TRAMO, "sed -n '$p' notas.md", 'sed -n 3p "$F"', 'grep hola notas.md | head', 'f=$(ls | sed -n 3p); echo $f',
    'sed -n "$(grep -n \'^| A1 \' lista.md | cut -d: -f1)p" lista.md',
    'sed -n "$(grep -in hola notas.md | cut -d: -f1 | head -1),+3p" notas.md',
  ];
  for (const c of lee) assert.strictEqual(U.formaDeEscribir(c), false, `lee: ${c}`);
  const escribe = [
    'sed -n "$(cat f)p" notas.md', 'sed -n `cat g` notas.md', 'sed -n "$N"p notas.md',
    'sed -n "$(grep -rn x . | cut -d: -f1)p" f', 'sed -n "$(grep -ln x f | cut -d: -f1)p" f', 'sed -n "$(grep -n x f g | cut -d: -f1)p" f',
    'sed -n "$(grep -n x $F | cut -d: -f1)p" f', 'sed -n "$(grep -n x f | cut -d: -f2)p" f',
    'f=$(ls | sed -n 3w); echo $f', "sed 's/a;b/c/' -i f", 'x=$(bash -c "sed -n \\"\\$(cat g)\\" f")',
    'awk -i inplace 1 f', 'ed f', 'sponge f', 'echo y > f', "printf 'y' | tee f", 'dd if=a of=f',
    "echo '$(grep -n ' ; sed -i s/x/y/ h.md ; echo ' f | cut -d: -f1)'", 'x=$(cat f); sed -n "${x}p" f',
    "echo \"$(echo '$(grep -n ' ; sed -i s/x/y/ h.md ; echo ' f | cut -d: -f1)')\"",
    "echo $'\\'' '$(grep -n ' ; sed -i s/x/y/ h.md ; echo ' f | cut -d: -f1)'",
  ];
  for (const c of escribe) assert.strictEqual(U.formaDeEscribir(c), true, `escribe: ${c}`);
  assert.strictEqual(U.formaDeEscribir('ls', { borrados: ['/x/h.md'] }), true, 'lo que el freno ya leyó que borra');
  assert.strictEqual(U.formaDeEscribir('ls', { deGit: ['/x/h.md'] }), true, 'lo que el freno ya leyó que repone');
  assert.strictEqual(U.conNumerosDeRenglon('sed -n "$(grep -n x f | cut -d: -f1)p" f'), 'sed -n "1p" f');
  assert.strictEqual(U.conNumerosDeRenglon("echo '$(grep -n x f | cut -d: -f1)'"), "echo '$(grep -n x f | cut -d: -f1)'", 'entre comillas simples, texto');
  assert.strictEqual(U.conNumerosDeRenglon('echo \\$(grep -n x f | cut -d: -f1)'), 'echo \\$(grep -n x f | cut -d: -f1)', 'escapado, texto');
});

// T4 CadaDecision_VaAlRegistro
// 🔴 Falla con: el freno que no anota (lo de antes), una regla fuera de la lista del registro, o el texto del comando
//    en la línea en vez de su huella.
test('T4 CadaDecision_VaAlRegistro @fix-T-1027 — freno, aviso y paso de una escritura; una lectura no', () => {
  const c = corral();
  try {
    assert.strictEqual(c.correr(CD + "sed -i 's/hola/chau/' notas.md").salida, 2);
    assert.strictEqual(c.correr(CD + TRAMO).salida, 0);
    assert.strictEqual(c.correr(`echo y > ${path.join(c.home, 'otra.txt')}`).salida, 0);
    assert.strictEqual(c.correr('ls').salida, 0);
    const lineas = c.registro();
    const pares = lineas.map((l) => `${l.regla}/${l.veredicto}`);
    assert.deepStrictEqual(pares, ['historia-por-consola/bloqueo', 'carpeta-sin-resolver/aviso', 'escritura/paso'], JSON.stringify(lineas));
    const texto = JSON.stringify(lineas);
    assert.ok(!texto.includes('notas.md') && !texto.includes('NADIE_DEFINIDA'), `sólo la huella: ${texto}`);
  } finally { c.limpiar(); }
});

// T5 ReglaDelBloqueo_PorElCartel
// 🔴 Falla con: un cartel conocido que cae en `otra`, o una regla que el registro común no tiene en su lista.
test('T5 ReglaDelBloqueo_PorElCartel @fix-T-1027 — cada cartel con su regla, todas en la lista del registro', () => {
  const casos = [
    ['⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA', 'historia-por-consola'],
    ['⛔ tycon-pipeline — ESCRITURA DIRECTA AL ESTADO DEL PIPELINE', 'estado-del-pipeline'],
    ['🔒 CONSTANCIA SIN MIRAR — x', 'constancia'],
    ['⛔ tycon-pipeline — CÓDIGO SIN CARRIL (repo bajo el arnés TYCON, sin pip', 'carril'],
    ['🔒 GUARDAR: no guarda.', 'guardar'],
    ['algo nuevo', 'otra'],
  ];
  for (const [cartel, regla] of casos) assert.strictEqual(DR.decisionDelBloqueo(cartel).regla, regla, cartel);
  assert.deepStrictEqual(DR.decisionDe({ carpetasSinMirar: ['x'] }), { freno: DR.FRENO, regla: 'carpeta-sin-resolver', veredicto: 'aviso' });
  assert.strictEqual(DR.decisionDe(null), null, 'una lectura no se anota');
  assert.strictEqual(DR.decisionDe(null, { escribe: true }).veredicto, 'paso');
  const GR = require(path.join(RAIZ, 'scripts', 'lib', 'guard-record.js'));
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'carpeta-sin-mirar-gr-'));
  try {
    for (const regla of ['historia-por-consola', 'estado-del-pipeline', 'constancia', 'carril', 'guardar', 'otra', 'carpeta-sin-resolver', 'escritura']) {
      for (const veredicto of ['bloqueo', 'aviso', 'paso']) {
        const r = GR.anotar({ freno: DR.FRENO, regla, veredicto, cmd: 'x', home: casa });
        assert.ok(r && r.escrito !== false, `${regla}/${veredicto}: ${JSON.stringify(r)}`);
      }
    }
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
});
