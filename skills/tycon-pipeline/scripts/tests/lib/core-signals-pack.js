'use strict';
/**
 * core-signals-pack.js — un paquete de prueba que cubre las terminaciones con datos, para las suites que pasan por el
 * freno de guardar con código de juguete (@story-9.3, AC 14).
 *
 * Un archivo de un lenguaje que lee o filtra datos que ninguna señal fuerte cubre frena como «no medido».
 * Las suites cuyo escenario guarda un `src/a.js` sin un paquete que lo cubra no prueban eso: prueban otra regla. Esta
 * ayuda les da a su escenario el paquete que tendría un producto: una carpeta de paquetes con una copia de los paquetes
 * de esta copia del arnés más `datos-de-prueba`, con una señal fuerte sin `files` (cubre todo) que nunca dispara. No
 * apaga el freno: un `.java` sigue cubierto por la señal, y una señal de verdad sigue frenando igual.
 *
 *   instalar()  pone `TYCON_PACKS_DIR` en esa carpeta (en este proceso y en lo que lanza) y la borra al salir. Se llama
 *               arriba de la suite, junto a `TYCON_PACKS_DEFAULT = 'all'`, que activa todos los paquetes.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..', '..', '..', '..');

function instalar() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'paquetes-de-prueba-')));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ya no está */ } });
  const reales = process.env.TYCON_PACKS_DIR || path.join(RAIZ, 'packs');
  let nombres = [];
  try { nombres = fs.readdirSync(reales).filter((n) => fs.existsSync(path.join(reales, n, 'pack.json'))); } catch (_) { nombres = []; }
  for (const n of nombres) fs.cpSync(path.join(reales, n), path.join(dir, n), { recursive: true });
  const propio = path.join(dir, 'datos-de-prueba');
  fs.mkdirSync(path.join(propio, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(propio, 'agents', 'rev-datos-de-prueba.md'), '---\nname: rev-datos-de-prueba\n---\n# rev-datos-de-prueba\n');
  fs.writeFileSync(path.join(propio, 'pack.json'), JSON.stringify({
    name: 'datos-de-prueba', description: 'el detector de datos del escenario de una suite: cubre todo y nunca dispara',
    reviewers: [{ agent: 'rev-datos-de-prueba', group: 'condicional', when: { files: '\\.nunca-esto$' }, surface: { paths: ['**/*.nunca-esto'] }, depth: 'lean', prefixes: ['DDP'] }],
    shortPathSignals: [{ id: 'datos-de-prueba', strength: 'strong', pattern: '(?!)', says: 'nunca dispara' }],
  }, null, 2));
  process.env.TYCON_PACKS_DIR = dir;
  return dir;
}

module.exports = { instalar };
