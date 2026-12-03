'use strict';
// bash-write-trash.test.js — el freno de escrituras por consola con la Papelera (A358). Mover a la Papelera una carpeta de
// trabajo entera que trae constancias no escribe una constancia: la copia queda fuera de todo repo. Mover, copiar o
// escribir una constancia suelta, o traer una a un repo, sigue frenando.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GATE = path.join(__dirname, '..', 'on-bash-write-gate.js');
const CONSTANCIA = /una constancia de cambio de control no se escribe a mano/;

/** Una HOME propia con su Papelera y una copia de trabajo que trae una constancia. */
function corral(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-papelera-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const home = path.join(raiz, 'home');
  const papelera = path.join(home, '.Trash');
  const copia = path.join(raiz, 'copia');
  fs.mkdirSync(papelera, { recursive: true });
  fs.mkdirSync(path.join(copia, '.git'), { recursive: true });
  fs.mkdirSync(path.join(copia, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(copia, '.github', 'control-changes', 'c.json'), '{}\n');
  fs.writeFileSync(path.join(raiz, 'suelta.json'), '{}\n');
  return { raiz, home, papelera, copia };
}

/** El freno de verdad, en su proceso, parado en la carpeta de arriba de la copia. */
function correr({ home, raiz }, command) {
  const base = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_')) base[k] = v;
  const r = spawnSync(process.execPath, [GATE], {
    input: JSON.stringify({ tool_name: 'Bash', session_id: 's-papelera', cwd: raiz, tool_input: { command } }),
    env: { ...base, HOME: home, USERPROFILE: home, TYCON_NO_RUN_CHANGE: '1' }, encoding: 'utf8', timeout: 15000,
  });
  return { salida: r.status, stderr: String(r.stderr) };
}

// 🔴 Falla con: el freno que lee la copia entera en la Papelera como escribir sus constancias (MacBook, 30/11).
test('T1 Trash_WholeWorkFolder_Passes @fila-A358 — una carpeta de trabajo entera a la Papelera pasa', (t) => {
  const c = corral(t);
  for (const cmd of [`mv ${c.copia} ~/.Trash/`, `mv ${c.copia} ${c.papelera}/`, `mv ${c.copia} ${c.papelera}/copia-vieja`, `mv ${c.copia} "$HOME/.Trash"`]) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 0, `${cmd}: pasa (${r.stderr.slice(0, 200)})`);
  }
});

// lo que tiene que seguir frenando
test('T2 Trash_LooseRecordOrIntoARepo_StillBlocks @fila-A358 — una constancia suelta, o traerla a un repo, sigue frenando', (t) => {
  const c = corral(t);
  // sacar una constancia del repo (`mv <constancia> ~/.Trash/`) no frena hoy, ni antes de este cambio: borrarla lo ve la CI
  for (const cmd of [
    `mv ${path.join(c.raiz, 'suelta.json')} ${path.join(c.copia, '.github', 'control-changes', 'nueva.json')}`,   // escribir una
    `cp -r ${c.copia} ${path.join(c.raiz, 'otro-repo')}`,                  // la copia entera a otro lugar que no es la Papelera
    `mv ${c.copia} ${path.join(c.papelera, '..', 'proyecto')}`,           // por la Papelera, pero a otro lado
  ]) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 2, `${cmd}: frena`);
    assert.match(r.stderr, CONSTANCIA, cmd);
  }
});

// 🔴 Falla con (A477): un `$(…)` con un blanco adentro en el destino (`~/.Trash/x-$(date +%H%M%S)`) llegaba partido en dos
// palabras y sin su `)` final; el freno tomaba `+%H%M%S` como el destino, dentro de la carpeta del comando, y frenaba el
// mover a la Papelera de una copia vieja.
test('T3 Trash_DestinationWithCommandSubstitution_Passes @fila-A477 — un $(…) con blancos en el destino a la Papelera pasa', (t) => {
  const c = corral(t);
  for (const cmd of [
    `mv ${c.copia} ~/.Trash/copia-$(date +%H%M%S)`,
    `mv ${c.copia} "$HOME/.Trash/copia-$(date +%Y%m%d-%H%M%S)"`,
    `mv ${c.copia} ${c.papelera}/copia-$(date +%s)`,
  ]) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 0, `${cmd}: pasa (${r.stderr.slice(0, 200)})`);
  }
});

// …y un destino con `$(…)` dentro de un repo sigue frenando, con comillas o sin ellas; el que no se cerraba también
test('T4 Trash_SubstitutionIntoARepo_StillBlocks @fila-A477 — cp o mv a un $(…) dentro de un repo sigue frenando', (t) => {
  const c = corral(t);
  const suelta = path.join(c.raiz, 'suelta.json');
  const destino = '.github/control-changes/nueva.json';
  for (const cmd of [
    `cp ${suelta} "$(git -C ${c.copia} rev-parse --show-toplevel)/${destino}"`,
    `mv ${suelta} "$(git -C ${c.copia} rev-parse --show-toplevel)/${destino}"`,
    `cd ${c.copia} && mv ${suelta} $(pwd)/${destino}`,
    `mv ${c.copia} "${c.copia}/../copia/sub-$(date +%H%M%S)"`,
    // sólo el destino que es una carpeta dentro de la Papelera se lee entero (revisión): un `$(…)` en un origen, un
    // destino real después de la palabra de la Papelera, un `..` dentro del `$(…)` o un `$(` entre comillas simples se
    // leen como siempre
    `mv $(echo ${c.copia}) ${path.join(c.raiz, 'otro-repo')}/sub`,
    `cp -r $(echo ${c.copia}) ${path.join(c.raiz, 'otro-repo')}/sub`,
    `mv ${c.copia} ~/.Trash/x-$(date +%H%M%S) ${path.join(c.raiz, 'otro-repo')}/`,
    `mv ${c.copia} ~/.Trash/$(echo ../repo-en-casa/sub)`,
    `cp -r '$(' ${c.copia} ${path.join(c.raiz, 'otro-repo')}/`,
    // lo que imprime un `$(…)` sin comillas el shell lo parte en palabras, y la última es el destino: `$(echo viejo .)`
    // mueve a `.`, y una fecha con blancos deja el último pedazo como destino (segunda vuelta de la revisión)
    `cd ${c.raiz} && mv ${c.copia} ~/.Trash/$(echo viejo .)`,
    `cd ${c.raiz} && mv ${c.copia} ~/.Trash/copia-$(date "+%Y %m %d")`,
    // una fecha que imprime un punto arma un `..` que el texto no muestra (tercera vuelta)
    `mv ${c.copia} ~/.Trash/$(date +.).`,
    `mv ${c.copia} ~/.Trash/$(date +.)$(date +.)`,
  ]) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 2, `${cmd}: frena`);
    assert.match(r.stderr, CONSTANCIA, cmd);
  }
});

// 🔴 Falla con (A479): un destino armado con un `$(…)` o comillas invertidas SIN comillas, que nombra la carpeta de las
// constancias, pasaba: la lectura de las palabras partía el `$(…)` en sus blancos y el destino que quedaba no la nombraba.
// Con comillas ya frenaba.
test('T5 Records_UnquotedSubstitutionDestination_Blocks @fila-A479 — cp, mv o install a un $(…) sin comillas que nombra las constancias frena', (t) => {
  const c = corral(t);
  const suelta = path.join(c.raiz, 'suelta.json');
  const tope = `git -C ${c.copia} rev-parse --show-toplevel`;
  for (const cmd of [
    `cp ${suelta} $(${tope})/.github/control-changes/nueva.json`,
    `mv ${suelta} $(${tope})/.github/control-changes/nueva.json`,
    `install -m 644 ${suelta} $(${tope})/.github/control-changes/nueva.json`,
    `cp ${suelta} \`${tope}\`/.github/control-changes/nueva.json`,
  ]) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 2, `${cmd}: frena`);
    assert.match(r.stderr, CONSTANCIA, cmd);
  }
  // la de las exenciones ya frenaba, con su propio cartel, y sigue frenando
  const ex = correr(c, `cp ${suelta} $(${tope})/.tycon/exemptions.jsonl`);
  assert.strictEqual(ex.salida, 2);
  assert.match(ex.stderr, /la constancia de una exención no se escribe a mano/);
  // un destino armado igual que no nombra las constancias sigue pasando
  for (const cmd of [`cp ${suelta} $(${tope})/docs/x.json`, `cp ${suelta} $(${tope})/docs/viejo-$(date +%s).json`]) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 0, `${cmd}: pasa (${r.stderr.slice(0, 200)})`);
  }
});
