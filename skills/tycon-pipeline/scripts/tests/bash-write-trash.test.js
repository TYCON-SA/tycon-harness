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
    `mv ${c.copia} ~/.Trash/copia-$(date "+%Y %m %d")`,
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
    // sin comillas: pasaba en main, porque el destino partido no nombraba la constancia
    `cp ${suelta} $(git -C ${c.copia} rev-parse --show-toplevel)/${destino}`,
    `cd ${c.copia} && mv ${suelta} $(pwd)/${destino}`,
    `mv ${c.copia} "${c.copia}/../copia/sub-$(date +%H%M%S)"`,
  ]) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 2, `${cmd}: frena`);
    assert.match(r.stderr, CONSTANCIA, cmd);
  }
});
