'use strict';
// core-tycon-context.test.js — los archivos del núcleo que ya se limpiaron no vuelven a nombrar los productos de una
// organización ni a decir que una regla es «de TYCON». La regla sale de la auditoría del 3/12 (T-410): el núcleo dice la
// regla, y el contexto de la organización va a su perfil, a su paquete o al anexo privado. La lista de archivos crece con
// cada tanda de T-410; la última la pasa a un control del núcleo.
// Las pruebas y sus datos se quedan con sus nombres inventados: no están en la lista.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = process.env.CORE_CONTEXT_ROOT || path.join(__dirname, '..', '..');

// los productos inventados con que el arnés contaba sus casos, y una persona del equipo
const PRODUCTS = /\b(?:FRESNO\w*|Ceibo\w*|Pacara\w*|Ebano\w*|Totora\w*|Nimbo\w*|Lapacho|Gustavo)\b/;
// una regla atribuida a la organización
const OWNED = /stack TYCON|harness TYCON|TYCON harness|estándar TYCON|TYCON standard|TYCON no es|TYCON is not|en TYCON\b|TYCON stack/;

// tanda 1: mensajes y nombres en el código
const CLEAN = [
  'scripts/hooks/safety-guard-pre.sh',
  'guides/safety-guard.md',
  'guides/safety-guard.en.md',
  'scripts/hooks/unpushed-work-notice.js',
  'skills/tycon-pipeline/scripts/on-frontmatter-write.js',
  'skills/tycon-pipeline/steps/step-09-findings.md',
  'scripts/metrics/states.json',
  'scripts/ci/audit-dependencies.js',
  // tanda 4: el índice de las guías y las fichas de las piezas, sin las guías de un paquete
  'INDEX.md',
  'guides/pieces/guides.md',
  'guides/pieces/guides.en.md',
  'guides/pieces/ci.md',
  'guides/pieces/ci.en.md',
  'guides/harness-pieces.md',
  'guides/harness-pieces.en.md',
];

/** Los renglones de un archivo limpio que nombran un producto o atribuyen la regla a la organización. */
function dirty(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8').split('\n')
    .map((text, i) => ({ line: i + 1, text }))
    .filter(({ text }) => PRODUCTS.test(text) || OWNED.test(text))
    .map(({ line, text }) => `${rel}:${line}: ${text.trim().slice(0, 140)}`);
}

test('T1 Limpios_SinProductosNiReglasDeLaOrganizacion @T-410 — los archivos ya limpiados no nombran productos ni «stack TYCON»', () => {
  const found = CLEAN.flatMap((rel) => dirty(ROOT, rel));
  assert.deepStrictEqual(found, [], `${found.join('\n')}\n→ la regla queda genérica en el núcleo; el caso va al anexo privado o al perfil`);
});

test('T2 ElDetector_VeLoQueTieneQueVer @T-410 — los patrones agarran los casos de la auditoría y no a la marca del arnés', () => {
  for (const s of ['caso FRESNO 2026-08-25', 'Ceibo Story 4.2', 'PacaraService.cs', 'EbanoProject E6-S5', 'el caso de Gustavo']) assert.ok(PRODUCTS.test(s), s);
  for (const s of ['adaptado al stack TYCON', 'freno de mano del harness TYCON', '(estándar TYCON)', 'en TYCON van por migration']) assert.ok(OWNED.test(s), s);
  for (const s of ['🛑 TYCON safety-guard BLOCK', 'TYCON_SAFETY_GUARD=0', 'install-tycon-hooks.sh', 'tycon-new-migration']) assert.ok(!PRODUCTS.test(s) && !OWNED.test(s), s);
});
