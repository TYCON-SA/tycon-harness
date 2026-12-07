#!/usr/bin/env node
'use strict';
// owner-next-installed-script.test.js — T-554: el comando que owner-next le pide repetir a la sesión, para la firma de un
// cambio de control, nombra siempre el guion del arnés instalado.
//
// El caso (#2346, en la MacBook): la sesión pidió la firma con el guion de su copia de trabajo
// (`bash scripts/ci/run-base-controls.sh approve … --entries …`). owner-next le devolvió ese mismo comando para repetir.
// Al repetirlo, el freno de firmas gastó el click y el freno de constancias lo negó después, porque pide el guion
// instalado. Repetido con el guion instalado, el click ya no estaba. Ahora owner-next arma la repetición con la ruta
// absoluta del guion instalado: la primera repetición pasa los dos frenos.
//
// Correr: node --test scripts/tests/owner-next-installed-script.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const sl = require(path.join(RAIZ, 'scripts', 'lib', 'signature-list.js'));

const INSTALADO = '/opt/arnes-instalado/scripts/ci/run-base-controls.sh';
const ENTRADAS = JSON.stringify([{ path: 'scripts/lib/signatures.js', blob: 'abc' }]);

test('T1 Repetir_GuionDeLaCopia_PasaAlInstalado', () => {
  const r = sl.comandoParaRepetir(['scripts/ci/run-base-controls.sh', 'approve', '--root', '/repo', '--out', '.github/control-changes/', '--entries', ENTRADAS], { guionInstalado: INSTALADO });
  assert.ok(r.startsWith(`bash '${INSTALADO}' 'approve'`), r);
  assert.ok(!r.includes("'scripts/ci/run-base-controls.sh'"), 'no queda la ruta relativa de la copia');
  assert.ok(r.includes(`'${ENTRADAS}'`), 'el resto del comando no cambia');
});

test('T2 Repetir_GuionDeOtraCopiaAbsoluta_PasaAlInstalado', () => {
  const r = sl.comandoParaRepetir(['/srv/copias/arnes--slot-1/scripts/ci/run-base-controls.sh', 'approve', '--root', '/repo'], { guionInstalado: INSTALADO });
  assert.ok(r.startsWith(`bash '${INSTALADO}' 'approve'`), r);
});

test('T3 Repetir_YaEsElInstalado_NoCambia', () => {
  const r = sl.comandoParaRepetir([INSTALADO, 'approve', '--root', '/repo'], { guionInstalado: INSTALADO });
  assert.ok(r.startsWith(`bash '${INSTALADO}' 'approve'`), r);
});

test('T4 Repetir_SinGuionInstalado_QuedaComoSePidio', () => {
  // una máquina sin el arnés instalado (un clon): no hay otro guion que nombrar, y no se inventa uno
  const r = sl.comandoParaRepetir(['scripts/ci/run-base-controls.sh', 'approve', '--root', '/repo'], { guionInstalado: null });
  assert.ok(r.startsWith("bash 'scripts/ci/run-base-controls.sh' 'approve'"), r);
});

test('T5 Repetir_OtroGuion_NoSeToca', () => {
  // sólo el guion de las constancias: el de las demás firmas (marker.js) sigue como se pidió
  const r = sl.comandoParaRepetir(['skills/tycon-pipeline/scripts/marker.js', 'mark-tested', '--acs', '3'], { guionInstalado: INSTALADO });
  assert.ok(r.startsWith("node 'skills/tycon-pipeline/scripts/marker.js' 'mark-tested'"), r);
});

test('T6 GuionInstalado_SeBuscaComoLoBuscaElGuion', () => {
  // sin decírselo, lo busca en el arnés instalado de la casa: en una casa sin arnés instalado, no hay
  assert.strictEqual(sl.guionInstalado({ home: path.join(RAIZ, 'no-existe-esta-casa') }), null);
});

test('T7 Repetir_SinDecirleNada_NoRompe', () => {
  // como lo llama owner-next, sin el guion: lo busca en la casa que le dan, y en una sin arnés instalado queda como se pidió
  const r = sl.comandoParaRepetir(['scripts/ci/run-base-controls.sh', 'approve', '--root', '/repo'], { casa: path.join(RAIZ, 'no-existe-esta-casa') });
  assert.ok(r.startsWith("bash 'scripts/ci/run-base-controls.sh' 'approve'"), r);
  assert.strictEqual(typeof sl.comandoParaRepetir(['m.js', 'x']), 'string');
});
