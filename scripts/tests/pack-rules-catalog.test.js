'use strict';

/**
 * pack-rules-catalog.test.js — el catálogo de reglas de un paquete se lee junto al del núcleo.
 *
 * EL AGUJERO QUE CIERRA: las reglas de los revisores de un paquete se mudaron del catálogo del núcleo al de su paquete
 * (`packs/<p>/guides/advisor-rules-catalog.md`). Si los lectores siguen mirando sólo el del núcleo, nada da error: el
 * cartel de un crítico de un revisor de paquete sale sin el nombre en llano de su regla, el conteo la pierde y la poda
 * la cuenta como citada sin documentar. Estas pruebas arman un árbol de juguete con el núcleo y un paquete y miran los
 * tres lectores.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const catalogo = require(path.join(RAIZ, 'scripts', 'lib', 'rules-catalog.js'));
const critica = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-display.js'));

function tmp(prefijo) { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefijo))); }
function escribir(raiz, rel, texto) { const f = path.join(raiz, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); }

/** Un árbol con el catálogo del núcleo (un revisor, CORE-C1) y un paquete `lab` con su revisor y su catálogo (LAB-C1). */
function arbol() {
  const raiz = tmp('pack-catalog-');
  escribir(raiz, 'guides/advisor-rules-catalog.md', [
    '# Catálogo', '', '## Core — `core-reviewer`', '', '| ID | Regla | Fix |', '|---|---|---|',
    '| **CORE-C1** | Secreto en el código | Sacarlo |', '',
  ].join('\n'));
  escribir(raiz, 'adapters/codex/agents/core-reviewer.toml', 'name = "core-reviewer"\n');
  escribir(raiz, 'packs/lab/pack.json', JSON.stringify({ name: 'lab', description: 'laboratorio', reviewers: [] }));
  escribir(raiz, 'packs/lab/agents/lab-reviewer.md', '---\nname: lab-reviewer\n---\n# lab\n\n- [LAB-C1] webhook sin firma\n');
  escribir(raiz, 'packs/lab/guides/advisor-rules-catalog.md', [
    '# Catálogo de reglas del paquete lab', '', '## Lab (paquete lab) — `lab-reviewer`', '', '| ID | Regla | Fix |', '|---|---|---|',
    '| **LAB-C1** | Webhook sin firma | Verificar la firma |', '',
  ].join('\n'));
  return raiz;
}

test('T1 Catalogo_DelPaquete_SeLeeConElDelNucleo @A235 — el conteo trae la regla del paquete con su dueño', () => {
  const raiz = arbol();
  assert.deepStrictEqual(catalogo.rutasDelCatalogo(raiz).map((r) => path.relative(raiz, r)),
    [path.join('guides', 'advisor-rules-catalog.md'), path.join('packs', 'lab', 'guides', 'advisor-rules-catalog.md')]);
  const r = catalogo.leer({ raiz });
  assert.strictEqual(r.estado, 'medido', r.motivo);
  const lab = r.lista.find((x) => x.regla === 'LAB-C1');
  assert.ok(lab, `la regla del paquete está: ${JSON.stringify(r.lista)}`);
  assert.strictEqual(lab.dueno, 'lab-reviewer');
  assert.strictEqual(lab.esRevisor, true, 'su dueño es un revisor del paquete, no «sin revisor»');
  // un catálogo pedido se lee solo, como siempre
  assert.ok(!catalogo.leer({ raiz, catalogo: path.join(raiz, 'guides', 'advisor-rules-catalog.md') }).lista.some((x) => x.regla === 'LAB-C1'));
});

test('T2 CartelDeCritico_ReglaDePaquete_ConNombre @A235 — el nombre en llano sale del catálogo del paquete', () => {
  const raiz = arbol();
  assert.strictEqual(critica.nombreEnLlano('LAB-C1', { arnes: raiz }), 'webhook sin firma');
  assert.strictEqual(critica.nombreEnLlano('CORE-C1', { arnes: raiz }), 'secreto en el código');
});

test('T3 Poda_ReglaDePaquete_NoEsZombiNiHuerfana @A235 — la poda la ve definida y citada por su dueño', () => {
  const raiz = arbol();
  const home = tmp('pack-catalog-home-');
  escribir(home, '.claude/agents/core-reviewer.md', '---\nname: core-reviewer\n---\n- [CORE-C1] secreto\n');
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'tools', 'rules-distill.js'), '--json'],
    { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_GUIDES_DIR: raiz, TYCON_CATALOG: '' } });
  assert.strictEqual(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  const nombra = (lista) => JSON.stringify(lista).includes('LAB-C1');
  assert.ok(!nombra(d.zombies), `no es zombi: ${JSON.stringify(d.zombies)}`);
  assert.ok(!nombra(d.orphans), `no es huérfana: ${JSON.stringify(d.orphans)}`);
  assert.ok(!nombra(d.ownerMismatch), `su dueño la cita: ${JSON.stringify(d.ownerMismatch)}`);
});
