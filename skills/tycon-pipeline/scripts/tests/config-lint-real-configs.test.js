'use strict';

/**
 * config-lint-real-configs.test.js — las configuraciones de proyectos de verdad no disparan nada en el catálogo.
 *
 * Un catálogo escrito de memoria da falsos positivos (por ejemplo, el bloque `i18n:` entero y
 * `visual_plan`, que sí los lee el arnés): un
 * lint que pone en rojo config legítima se apaga en una semana. Este caso mide el catálogo contra lo que los proyectos
 * declaran de verdad.
 *
 * 🔴 Lo que se mide son COPIAS GUARDADAS de las configuraciones de los proyectos (sin sus nombres: carpetas y repos
 * inventados, con las mismas claves y la misma forma), no los repos que haya en la máquina. Antes recorría `~/SourceCode`
 * y exigía que ningún proyecto disparara nada: el resultado dependía de qué repos tenía cada Mac. En una con un proyecto
 * que declara una lista `advisors:` (una clave que ninguna parte del arnés lee) salía roja sin ningún cambio en curso, y
 * en otra salía verde (T-1719). Ese aviso es correcto, y es del proyecto: lo da el lint en el propio proyecto.
 *
 * Los repos de la máquina se siguen mirando, pero sólo se INFORMAN: cada hallazgo sale como diagnóstico, con el archivo
 * y la clave, y la prueba no cambia de color. Que una prueba no lea la raíz de repos de la máquina para decidir su color
 * lo vigila scripts/tests/quick-suite-machine-independent.test.js.
 *
 * Al sumar una clave al catálogo que los proyectos usan, sumá su forma a CONFIGS_GUARDADAS.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/config-lint-real-configs.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const cl = require('../lib/config-lint.js');

// Las formas de las configuraciones de los proyectos del equipo (89 archivos, 24 formas distintas, medidas el
// 21/12/2026), con nombres inventados. Cada una es la de un proyecto que funciona: ninguna puede disparar nada.
const CONFIGS_GUARDADAS = Object.freeze({
  'solo-merge': 'merge:\n  mode: pr\n',
  'merge-con-chequeo': 'merge:\n  mode: pr\n  check: "public-ci"\nrepo_group:\n',
  'backend-con-i18n': [
    'visual_plan:',
    'i18n:',
    '  required: true                 # el revisor de textos corre',
    '  backend_required: true',
    '  backend_mechanism: null',
    '  locales_glob: "**/Resources/*.resx"',
    '  audiences:',
    '    operator: es',
    '    integration: en',
    '  spanish_variant: neutral',
    'evidence:',
    '  companion_repos:',
    '    - AcmeFrontEnd',
    '    - AcmeProject',
    '  fe_paths:                      # el lado del frontend',
    '    - AcmeFrontEnd',
    'merge:',
    '  mode: pr',
    '',
  ].join('\n'),
  'frontend-con-e2e-e-i18n': [
    'visual_plan:',
    'e2e:',
    '  gate: scripts/e2e-gate.sh',
    '  frontend_dir: .',
    '  critical_manifest: acme-app/tests/e2e/critical-specs.txt',
    'i18n:',
    '  required: true',
    '  hook: "useAcmeTranslation"',
    '  locales_glob: "**/src/locales/*.json"',
    '  backend_required: false',
    '  shared_libs:',
    '    - "shared/ui"',
    '  audiences:',
    '    operator: es',
    '  spanish_variant: neutral',
    '',
  ].join('\n'),
  'paquetes-y-hermanos': [
    'packs:',
    '  - bizuit',
    'evidence:',
    '  companion_repos:',
    '    - AcmeServer',
    '    - AcmeDashboard',
    'e2e:',
    '  frontend_dir: ../AcmeDashboard',
    '',
  ].join('\n'),
  'formularios-con-revision-profunda': [
    'e2e:',
    '  gate: scripts/e2e-gate.sh',
    '  frontend_dir: forms/runtime-app',
    '  critical_manifest: .tycon/e2e-critical-specs.txt',
    'deep_review_always_paths:',
    '  - forms/backend/Services/Plugins/**',
    '  - forms/backend/Program.cs',
    'merge:',
    '  mode: pr',
    '',
  ].join('\n'),
  'sin-portón-de-historia': 'pipeline:\n  story_gate: false\n',
  'formularios-con-paquete': [
    'merge:',
    '  mode: pr',
    'e2e:',
    '  bundle:',
    '    artifact: dist/form.dev.js',
    '    sources: src',
    '    rebuild: npm run build:dev',
    '  frontend_dirs:',
    '    - Acme-Consulta',
    '    - Acme-Gestion',
    'evidence:',
    '  fe_paths:',
    '    - Acme-Consulta',
    '    - Acme-Gestion',
    'repo_group:',
    '',
  ].join('\n'),
  'historias-con-patron': [
    'evidence:',
    '  companion_repos:',
    '    - AcmeBackend    # el backend del mismo producto',
    '    - AcmeForms',
    'repo_group:',
    'stories:',
    "  id_pattern: '^(?:[A-Z]{1,4}-)?\\d+(?:[.-]\\d+)*$'",
    '',
  ].join('\n'),
  'e2e-de-la-raiz': 'merge:\n  mode: pr\ne2e:\n  frontend_dir: .\n  critical_manifest: e2e/critical-specs.txt\nrepo_group:\n',
});

test('las configuraciones guardadas de los proyectos no disparan NADA', () => {
  for (const [nombre, txt] of Object.entries(CONFIGS_GUARDADAS)) {
    const h = cl.lintEsquema(txt);
    assert.deepEqual(h.map((x) => x.llave), [],
      `la configuración guardada «${nombre}» dispara falsos positivos: el catálogo de ESQUEMA está incompleto`);
  }
});

test('espejo: una clave que nadie lee sí dispara, también en una configuración guardada', () => {
  const h = cl.lintEsquema(`${CONFIGS_GUARDADAS['solo-merge']}advisors:\n  - tycon-plugin-security-basics\n`);
  assert.deepEqual(h.map((x) => x.llave), ['advisors'], 'la lista `advisors:` no la lee el arnés: el lint tiene que avisarla');
});

/** Las configuraciones de los repos de la máquina, hasta tres niveles bajo `raiz`. */
function configsDeLaMaquina(raiz) {
  const encontrados = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let es = [];
    try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (_e) { return; }
    for (const e of es) {
      if (!e.isDirectory() || e.name === 'node_modules') continue;
      if (e.name === '.tycon') {
        for (const n of ['advisors.yaml', 'advisors.yml']) {
          const f = path.join(dir, '.tycon', n);
          if (fs.existsSync(f)) encontrados.push(f);
        }
        continue;
      }
      if (e.name.startsWith('.')) continue;
      walk(path.join(dir, e.name), depth + 1);
    }
  };
  walk(raiz, 0);
  return encontrados;
}

test('los repos de la máquina: lo que disparan se informa, no cambia el color', (t) => {
  const raiz = path.join(os.homedir(), 'SourceCode');
  if (!fs.existsSync(raiz)) { t.diagnostic(`no medido: no existe ${raiz}`); return; }
  const encontrados = configsDeLaMaquina(raiz);
  let conAvisos = 0;
  for (const f of encontrados) {
    let h;
    try { h = cl.lintEsquema(fs.readFileSync(f, 'utf8')); } catch (e) { t.diagnostic(`no pude leer ${f}: ${e.message}`); continue; }
    if (!h.length) continue;
    conAvisos += 1;
    t.diagnostic(`aviso del proyecto (el arreglo va en ese proyecto, o en el catálogo si la clave la lee el arnés): ${f} → ${h.map((x) => x.llave).join(', ')}`);
  }
  t.diagnostic(`${encontrados.length} configuraciones de la máquina mirada(s), ${conAvisos} con avisos`);
});
