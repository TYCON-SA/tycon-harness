'use strict';

/**
 * export.test.js — la copia pública de cada paquete del arnés.
 *
 * Lo que no se puede perder, en orden de gravedad:
 *   · Que salga EXACTAMENTE lo del commit y de la lista blanca: nunca el árbol de trabajo, nunca lo privado de la
 *     publicación (denegados, reemplazos), nunca una superficie de un revisor de otro paquete.
 *   · Que con un hallazgo no quede ni copia ni temporal, y que «no pude mirar» sea 2 — nunca 0 ni 1.
 *   · Que cada repo de la copia sea UN commit, idéntico en cualquier máquina: plomería de git con la
 *     configuración de la máquina afuera.
 *
 * Arma en un temporal dos repos de mentira (un arnés y un agent-skills) con DOS commits cada uno, y pasa las tres
 * configuraciones SINTÉTICAS por opción: nunca lee la lista de denegación ni la tabla de reemplazos reales — son
 * privadas y en la copia pública, donde esta suite también corre, no existen.
 */

const test = require('./lib/suite-parts.js').test;   // se corre por partes: lib/suite-parts.js
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const EXPORTAR = path.join(RAIZ, 'scripts', 'publishing', 'export.js');
const DETECTOR = path.join(RAIZ, 'scripts', 'publishing', 'detector.js');

// ── git de la fixture: sin la configuración de la máquina, con autor y fechas fijas ────────────────
function sinGit(env) {
  const e = {};
  for (const [k, v] of Object.entries(env)) if (!k.startsWith('GIT_')) e[k] = v;
  return e;
}
const GIT_AISLADO = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

function gitFx(dir, args, opts = {}) {
  const env = {
    ...sinGit(process.env), ...GIT_AISLADO,
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com',
    ...(opts.env || {}),
  };
  const r = spawnSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { env, encoding: 'utf8', input: opts.input });
  if (r.status !== 0 && !opts.tolerar) throw new Error(`git ${args.join(' ')} (${dir}): ${r.stderr}`);
  return opts.tolerar ? r : r.stdout.trim();
}

let reloj = 1700000000;
function commitear(dir, mensaje, { sinAgregar = false } = {}) {
  reloj += 100;
  const fecha = `@${reloj} +0000`;
  if (!sinAgregar) gitFx(dir, ['add', '-A']);
  gitFx(dir, ['commit', '-q', '-m', mensaje], { env: { GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha } });
  return gitFx(dir, ['rev-parse', 'HEAD']);
}

function escribir(raiz, archivos) {
  for (const [rel, contenido] of Object.entries(archivos)) {
    const abs = path.join(raiz, rel);
    if (contenido === null) { fs.rmSync(abs, { recursive: true, force: true }); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, contenido);
  }
}

const clonar = (x) => JSON.parse(JSON.stringify(x));
// ── contenido de la fixture ────────────────────────────────────────────────────────────────────────
// (el del medio es un revisor de paquete de juguete: los revisores reales del stack viven en su paquete, en la capa)
const REVISORES = ['revisor-nucleo', 'revisor-del-paquete', 'revisor-cliente'];
const agente = (nombre, cuerpo) =>
  `---\nname: ${nombre}\ndescription: Revisor de mentira ${nombre}\nmodel: sonnet\ntools: Read, Grep, Glob\n---\n\n${cuerpo}\n`;

const MANIFIESTO = `${JSON.stringify({ advisors: REVISORES }, null, 2)}\n`;
const LINEA_BASE = `${JSON.stringify({
  fixed_at: '2026-01-01T00:00:00Z', tool: 'claude', runs: 1,
  cases: {
    'revisor-nucleo::caso-1': true,
    'revisor-del-paquete::caso-1': true,
    'revisor-nucleo::limpio': true,
    'revisor-cliente::caso-1': false,
  },
}, null, 2)}\n`;
const CATALOGO = [
  '# Catálogo de reglas', '', 'Intro.', '',
  '## Núcleo — `revisor-nucleo`', '', 'Reglas NUC-C1.', '',
  '## .NET — `revisor-del-paquete`', '', 'Reglas DOTNET-C1.', '', '```text', '~~~', '## esto no es un encabezado', '```', '',
  '## Cliente — `revisor-cliente`', '', 'Reglas XPAT-C1.', '',
  '## Agregar una regla nueva', '', 'Pasos.', '',
].join('\n');
const SUITES_BASE = `${JSON.stringify({ __doc: 'Suites de mentira.', diarias: [{ raiz: 'arnes', ruta: 'tests/uno.test.js', requiere: [] }] }, null, 2)}\n`;
const EXAMEN = [
  '{',
  '  "__doc": "Config del examen.",',
  '  "designated_machine": "Mac-Del-Equipo",',
  '  "days_between_runs": 2,',
  '  "scheduled_days": ["tuesday", "friday"],',
  '  "hour": "02:00"',
  '}', '',
].join('\n');
const DEUDA_REAL = '{\n  "debt": [\n    { "id": "X-1", "repo": "Equipo/Repo" }\n  ]\n}\n';
const DEUDA_SINTETICA = '{\n  "__doc": "sintética",\n  "debt": []\n}\n';

// La muestra de cada exclusión fija: un archivo que la exclusión cubre (así la regla «exclusión fija sin
// archivo» no salta en la fixture base, y cada prueba que la quiera ver roja borra una muestra).
function fijas() {
  try { return require(EXPORTAR).EXCLUIDOS_SIEMPRE || []; } catch { return []; }
}
function muestra(glob) {
  return glob.replace(/^\*\*\//, '').replace(/\/\*\*$/, '/muestra.txt').replace(/[*?]/g, 'x');
}
function muestras(fuente) {
  return fijas().filter((f) => f.fuente === fuente && !f.clase).map((f) => muestra(f.glob));
}

const LISTA_BASE = {
  __doc: 'Lista blanca sintética de la prueba.',
  packages: {
    core: {
      arnes: {
        in: ['README.md', '.gitignore', 'scripts/**', 'guides/**', 'build/**', 'adapters/**', 'commands/**'],
        out: [{ glob: 'guides/bizuit/*.md', reason: 'va al paquete bizuit' }],
      },
      'agent-skills': {
        in: ['.gitignore', 'skills/tycon-*/**', 'agents/*.md'],
        out: [
          { glob: 'packs/**', reason: 'cada manifiesto viaja con su paquete' },
          { glob: 'skills/bizuit-sdd/**', reason: 'va al paquete bizuit' },
        ],
      },
    },
    bizuit: {
      arnes: { in: ['guides/bizuit/bizuit-plugin.md'], out: [] },
      'agent-skills': {
        in: ['packs/bizuit/pack.json', 'agents/revisor-del-paquete.md', 'skills/bizuit-sdd/**'],
        out: [{ glob: 'skills/bizuit-sdd/tests/fixtures/bpmn/**', reason: 'procesos reales de clientes', until: '8.6' }],
      },
    },
  },
  suitesOutside: [],
  casesOutside: [],
  empty: {},
  synthetic: [],
};
const REEMPLAZOS_BASE = {
  pares: [{
    real: 'AcmeCorp', categoria: 'cliente',
    formas: [{ texto: 'AcmeCorp', anonimo: 'ClienteA' }, { texto: 'ACME', anonimo: 'CLIENTEA' }, { texto: 'acmecorp', anonimo: 'clientea' }],
    palabra: true, mayusculas: true, anonimoProsa: 'Cliente A',
  }],
  afuera: [],
};
const DENEGADOS_BASE = {
  terminos: [
    { patron: 'AcmeCorp', categoria: 'cliente', palabra: true },
    { patron: 'ACME', categoria: 'cliente', palabra: true, mayusculas: true },
  ],
  emailsPermitidos: ['arnes@tycon.com.ar'],
};
// El nombre público de mentira: el de verdad vive en scripts/publishing/public-repos.json, que no viaja.
const PUBLICO = { __doc: 'nombre público de mentira', org: 'example-org', repo: 'example-harness' };

// ── la fixture: se arma una vez y cada prueba trabaja sobre su copia ─────────────────────────────────
let plantilla = null;
function armarPlantilla() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exportador-plantilla-'));
  const arnes = path.join(dir, 'arnes');
  const skills = path.join(dir, 'agent-skills');
  for (const d of [arnes, skills]) {
    fs.mkdirSync(d, { recursive: true });
    gitFx(d, ['init', '-q', '-b', 'main']);
  }
  const deArnes = {
    'README.md': '# Arnés de mentira\n\nLo usa AcmeCorp todos los días.\n',
    '.gitignore': 'node_modules/\n*.log\n',
    'scripts/hola.js': "'use strict';\nmodule.exports = () => 'hola';\n",
    'scripts/tests/uno.test.js': "'use strict';\nrequire('node:assert').ok(true);\n",
    'scripts/tests/suites.json': SUITES_BASE,
    'scripts/controls-bench/baseline/claude-advisors.json': LINEA_BASE,
    'scripts/controls-bench/exam-config.json': EXAMEN,
    'scripts/publishing/synthetic/pipeline-debt.json': DEUDA_SINTETICA,
    'guides/guia.md': '# Guía\n\nPrimera versión.\n',
    'guides/advisor-rules-catalog.md': CATALOGO,
    'guides/bizuit/bizuit-plugin.md': '# Plugins de Bizuit\n\nCómo se arma uno.\n',
    'build/generate.js': fs.readFileSync(path.join(RAIZ, 'build', 'generate.js')),
    'build/equivalences.json': fs.readFileSync(path.join(RAIZ, 'build', 'equivalences.json')),
    'adapters/codex/agents/MANIFEST.json': MANIFIESTO,
  };
  for (const a of REVISORES) deArnes[`scripts/controls-bench/cases/advisors/${a}.json`] = `{ "agente": "${a}", "casos": [] }\n`;
  for (const m of muestras('arnes')) deArnes[m] = 'muestra de una exclusión fija\n';
  deArnes['scripts/ci/pipeline-debt.json'] = DEUDA_REAL;
  // El exportador lee los productos del registro de paridad; el de la fixture, uno que la lista ve
  deArnes['scripts/ci/product-parity.json'] =`${JSON.stringify({ grupos: { g: [{ producto: 'AcmeCorp', ruta: 'AcmeCorp/Backend' }] } }, null, 2)}\n`;
  escribir(arnes, deArnes);

  const deSkills = {
    '.gitignore': 'node_modules/\n',
    'skills/tycon-pipeline/SKILL.md': '---\nname: tycon-pipeline\n---\n\nOrquesta el pipeline.\n',
    'skills/tycon-pipeline/scripts/paso.js': "'use strict';\nmodule.exports = 1;\n",
    'agents/revisor-nucleo.md': agente('revisor-nucleo', 'Revisa el núcleo.'),
    'agents/revisor-del-paquete.md': agente('revisor-del-paquete', 'Revisa convenciones .NET.'),
    'agents/revisor-cliente.md': agente('revisor-cliente', 'Revisa lo del cliente.'),
    'packs/bizuit/pack.json': `${JSON.stringify({ name: 'bizuit', reviewers: [{ agent: 'revisor-del-paquete', group: 'base' }] }, null, 2)}\n`,
    'packs/clients/pack.json': `${JSON.stringify({ name: 'clients', reviewers: [{ agent: 'revisor-cliente', group: 'condicional' }, { agent: 'revisor-cliente', group: 'validacion' }] }, null, 2)}\n`,
    'skills/bizuit-sdd/SKILL.md': '---\nname: bizuit-sdd\n---\n\nProcesos BPM.\n',
    'skills/bizuit-sdd/tests/fixtures/bpmn/proceso.bpmn': '<definitions/>\n',
  };
  for (const m of muestras('agent-skills')) deSkills[m] = 'muestra de una exclusión fija\n';
  escribir(skills, deSkills);
  regenerarCodex(arnes, skills);

  const primero = { arnes: commitear(arnes, 'primero'), skills: commitear(skills, 'primero') };
  escribir(arnes, { 'scripts/segundo.js': "'use strict';\nmodule.exports = 2;\n", 'guides/guia.md': '# Guía\n\nSegunda versión.\n' });
  escribir(skills, { 'skills/tycon-pipeline/segundo.md': '# Segundo\n' });
  commitear(arnes, 'segundo');
  commitear(skills, 'segundo');
  return { dir, primero };
}

/** Las traducciones a Codex del arnés de mentira, con el generador REAL (copiado a la fixture). */
function regenerarCodex(arnes, skills) {
  const aux = fs.mkdtempSync(path.join(os.tmpdir(), 'exportador-codex-'));
  const r = spawnSync(process.execPath, [path.join(arnes, 'build', 'generate.js')], {
    encoding: 'utf8',
    env: { ...sinGit(process.env), TYCON_AGENTS_DIR: path.join(skills, 'agents'), HOME: aux, CODEX_HOME: path.join(aux, 'codex') },
  });
  fs.rmSync(aux, { recursive: true, force: true });
  assert.strictEqual(r.status, 0, `la fixture no pudo generar las traducciones a Codex: ${r.stderr}`);
}

const creados = [];
function fixture() {
  if (!plantilla) plantilla = armarPlantilla();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exportador-'));
  creados.push(dir);
  fs.cpSync(plantilla.dir, dir, { recursive: true });
  const fx = {
    dir,
    arnes: path.join(dir, 'arnes'),
    skills: path.join(dir, 'agent-skills'),
    primero: plantilla.primero,
    cfg: {
      lista: path.join(dir, 'cfg', 'allowlist.json'), reemplazos: path.join(dir, 'cfg', 'replacements.json'), denegados: path.join(dir, 'cfg', 'denylist.json'),
      // El nombre público va siempre por opción — el de verdad no viaja en la copia, donde esta suite corre
      publicRepos: path.join(dir, 'cfg', 'public-repos.json'),
    },
    salida: (nombre) => path.join(dir, 'out', nombre),
    config({ lista, reemplazos, denegados, publicRepos } = {}) {
      if (lista) fs.writeFileSync(fx.cfg.lista, JSON.stringify(lista, null, 2));
      if (reemplazos) fs.writeFileSync(fx.cfg.reemplazos, JSON.stringify(reemplazos, null, 2));
      if (denegados) fs.writeFileSync(fx.cfg.denegados, JSON.stringify(denegados, null, 2));
      if (publicRepos) fs.writeFileSync(fx.cfg.publicRepos, JSON.stringify(publicRepos, null, 2));
    },
  };
  fs.mkdirSync(path.join(dir, 'cfg'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fx.config({ lista: LISTA_BASE, reemplazos: REEMPLAZOS_BASE, denegados: DENEGADOS_BASE, publicRepos: PUBLICO });
  return fx;
}

/** Corre el exportador con las configuraciones de la fixture; las opciones que pasa la prueba mandan (van después). */
function exportar(fx, args, { env = {} } = {}) {
  const r = spawnSync(process.execPath, [EXPORTAR,
    '--allowlist', fx.cfg.lista, '--replacements', fx.cfg.reemplazos, '--denied', fx.cfg.denegados, '--public-repos', fx.cfg.publicRepos,
    '--harness', 'HEAD', '--agent-skills', 'HEAD', ...args], {
    cwd: fx.dir,
    encoding: 'utf8',
    env: { ...sinGit(process.env), TYCON_GUIDES_DIR: fx.arnes, TYCON_SKILLS_DIR: fx.skills, ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { json = null; }
  return { code: r.status, out: r.stdout || '', err: r.stderr || '', json };
}

const temporales = (fx) => fs.readdirSync(path.join(fx.dir, 'out')).filter((n) => n.includes('.exportando-'));

// ── «tiene par» lo decide la tabla: el reemplazo de verdad, con la caja del PAR ─────────
test('Exporter_TermHasPair_TheTableDecides', () => {
  const ex = require(EXPORTAR);
  const cats = ['cliente', 'persona', 'host-interno', 'maquina', 'interno'];
  const compilar = (pares) => ex.validarTabla({ pares, afuera: [] }, 'tabla de prueba', cats);
  const conMayusculas = { patron: 'Zorblax', categoria: 'cliente', palabra: true, mayusculas: true };
  // un par SIN mayusculas reemplaza cualquier caja: tapa al término aunque esté escrito en otra caja
  assert.ok(ex.termHasPair(conMayusculas, compilar([{ real: 'ZORBLAX', categoria: 'cliente', palabra: true, formas: [{ texto: 'ZORBLAX', anonimo: 'ZENIT' }] }])));
  // un par CON mayusculas sólo sus formas: un término sin caja escrito en otra caja no queda tapado
  const sinCaja = { patron: 'zorblax', categoria: 'cliente', palabra: true };
  assert.ok(!ex.termHasPair(sinCaja, compilar([{ real: 'Zorblax', categoria: 'cliente', palabra: true, mayusculas: true, formas: [{ texto: 'Zorblax', anonimo: 'Zenit' }] }])));
});

// ── el atajo de los reemplazos no cambia nada ─────────────────────────
// reemplazar() saltea un par si el texto, en minúsculas, no contiene la primera parte de ninguna de sus formas. Tiene
// que reemplazar igual cada caja, las partes separadas, el par que aparece recién después de otro reemplazo, y no
// atajear una forma con letras fuera de ASCII (la `i` de las expresiones y las minúsculas de JS pueden no coincidir).
test('Exporter_ReplaceShortcut_SameResultInEveryCase', () => {
  const ex = require(EXPORTAR);
  const cats = ['cliente', 'persona', 'host-interno', 'maquina', 'interno'];
  const pares = ex.validarTabla({ pares: [
    { real: 'ZorbCorp', categoria: 'cliente', palabra: true, formas: [{ texto: 'ZorbCorp', anonimo: 'AcmeCorp' }] },
    { real: 'Ñandúx', categoria: 'cliente', palabra: true, formas: [{ texto: 'Ñandúx', anonimo: 'Pato' }] },
  ], afuera: [] }, 'tabla de prueba', cats);
  const r = (t) => ex.reemplazar(t, pares, false);
  assert.deepStrictEqual([r('la ZorbCorp').texto, r('la ZORBCORP').texto, r('la zorbcorp').texto, r('la zorb-corp').texto, r('la Zorb Corp').texto],
    ['la AcmeCorp', 'la ACMECORP', 'la acmecorp', 'la acmecorp', 'la AcmeCorp'], 'cada caja y las partes separadas');
  assert.deepStrictEqual([...r('ZorbCorp y zorbcorp').cuenta], [['ZorbCorp', 2]], 'la cuenta, igual');
  assert.strictEqual(r('ÑANDÚX').texto, 'PATO', 'una forma con letras fuera de ASCII no se atajea');
  assert.deepStrictEqual([r('nada que ver').texto, r('nada que ver').cuenta.size], ['nada que ver', 0], 'sin la primera parte, nada');
});

// En el arnés del equipo, las guías privadas protegidas por su nombre de archivo (export.js y los
// «out» de la lista blanca) están cubiertas por su archivo, no por un reemplazo. En la copia pública no están.
test('T64 PreC1_ExporterExplainBeforeAfter — las guías privadas reales, cada una cubierta por su archivo', { skip: !fs.existsSync(path.join(RAIZ, 'perfil-equipo.json')) && 'copia pública: sin las guías privadas ni la configuración' }, () => {
  const r = spawnSync(process.execPath, [EXPORTAR, '--explain', '--json', '--harness', 'HEAD', '--agent-skills', 'HEAD'], { cwd: RAIZ, encoding: 'utf8',
    env: { ...sinGit(process.env), TYCON_GUIDES_DIR: RAIZ } });
  assert.strictEqual(r.status, 0, r.stderr);
  const tabla = JSON.parse(r.stdout);
  assert.deepStrictEqual(tabla.exclusionesSinArchivo, [], 'ninguna exclusión del arnés queda sin su archivo');
  // las guías privadas por nombre de archivo, en guides/ o en guides/decisions/; las de
  // guides/bizuit/ van a su paquete, no son privadas
  const porNombre = tabla.coberturaExclusiones.filter((x) => x.fuente === 'arnes' && x.origen !== 'afuera-privado' && /^guides\/(?:decisions\/)?[^/]+\.md$/.test(x.glob));
  assert.ok(porNombre.length >= 3, `las tres guías privadas por nombre de archivo (hay ${porNombre.length})`);
  for (const x of porNombre) {
    assert.ok(x.archivos >= 1, `${x.origen} ${x.glob}: cubierta por su archivo real`);
    assert.strictEqual(x.reemplazos, 0, `${x.glob}: no por un reemplazo`);
  }
});

// ══ los papeles y el repo único ════════════════════════════════════════════════════════════════
// Los marcadores de bloque se arman por partes: ninguna línea de este archivo es exactamente un marcador (el exportador
// frena un marcador solo en su línea fuera de un `.md`).
const MARCA = {
  IS: '<!-- ' + 'tycon:internal-start -->',
  IE: '<!-- ' + 'tycon:internal-end -->',
  PS: '<!-- ' + 'tycon:public-only',
  PE: '-' + '->',
};
// ── T9 — el nombre público, en un solo lugar ─────────────────────────────────────────────────────────
// La clasificación de cada commit (whatShips, la que usan los frenos) lee el nombre público del MISMO commit: un
// archivo roto es «no pude mirar» (tira), nunca «sin nombre público»; ausente (la copia pública no lo trae), sigue sin él.
// Tragarse cualquier error del lector lo haría pasar por «sin nombre público».
test('PublicNameExceptions_Reader_EveryEntryWithPathAndWhy_NoDuplicates', () => {
  // las excepciones de la dirección del repo público: cada archivo con su motivo, una sola vez
  const ex = require(EXPORTAR);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'excepciones-nombre-'));
  try {
    const leer = (datos) => { const f = path.join(dir, 'x.json'); fs.writeFileSync(f, typeof datos === 'string' ? datos : JSON.stringify(datos)); return ex.readPublicNameExceptions(f); };
    assert.deepStrictEqual(leer({ files: [{ path: 'a.js', why: ' una etiqueta ' }, { path: 'carpeta/', why: 'datos' }] }), [{ path: 'a.js', why: 'una etiqueta' }, { path: 'carpeta/', why: 'datos' }]);
    for (const [que, datos, re] of [
      ['sin lista', {}, /no traen "files"/],
      ['sin motivo', { files: [{ path: 'a.js', why: '  ' }] }, /a\.js no trae "why"/],
      ['sin ruta', { files: [{ why: 'x' }] }, /no trae "path"/],
      ['repetida', { files: [{ path: 'a.js', why: 'x' }, { path: 'a.js', why: 'y' }] }, /a\.js está dos veces/],
      ['JSON roto', '{ "files": ', /./],
    ]) assert.throws(() => leer(datos), re, que);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WhatShips_PublicRepos_BrokenIsCouldNotLook', () => {
  const ex = require(EXPORTAR);
  const clasificar = (fx) => {
    const ctx = { repos: { arnes: { dir: fx.arnes }, 'agent-skills': { dir: fx.skills } } };
    ex.prepararFuentes(ctx, { arnes: 'HEAD', 'agent-skills': 'HEAD' }, fx.cfg);
    ex.whatShips(ctx);
    return ctx.publicRepo;
  };
  const sinArchivo = fixture();
  assert.strictEqual(clasificar(sinArchivo), null, 'sin el archivo en el commit, sin nombre público');
  const sano = fixture();
  escribir(sano.arnes, { 'scripts/publishing/public-repos.json': `${JSON.stringify(PUBLICO, null, 2)}\n` });
  commitear(sano.arnes, 'el nombre público');
  assert.deepStrictEqual(clasificar(sano), { org: 'example-org', repo: 'example-harness' }, 'el del commit');
  for (const [que, texto] of [['JSON roto', '{ "org": '], ['sin repo', '{ "org": "example-org" }\n'], ['carácter inválido', '{ "org": "example org", "repo": "x" }\n']]) {
    const roto = fixture();
    escribir(roto.arnes, { 'scripts/publishing/public-repos.json': texto });
    commitear(roto.arnes, `nombre público: ${que}`);
    assert.throws(() => clasificar(roto), /public-repos\.json|nombre público/, `${que}: tira nombrando el archivo, no sigue sin nombre`);
  }
});

// ── los frenos de nombres ──────────────────────────────────────────────────────────
// los frenos de nombres miran el .md ENTERO, bloques internos incluidos
test('WhatShips_InternalBlocks_FrenosSeeWholeFile', () => {
  const fx = fixture();
  const { IS, IE, PS, PE } = MARCA;
  escribir(fx.arnes, { 'guides/x.md': ['# Guía', '', IS, 'Lo usa AcmeCorp.', IE, PS, 'sólo afuera', PE, ''].join('\n') });
  commitear(fx.arnes, 'un nombre dentro de un bloque interno');
  const ex = require(EXPORTAR);
  const ctx = { repos: { arnes: { dir: fx.arnes }, 'agent-skills': { dir: fx.skills } } };
  ex.prepararFuentes(ctx, { arnes: 'HEAD', 'agent-skills': 'HEAD' }, fx.cfg);
  const piezas = ex.whatShips(ctx).ofFile('arnes', 'guides/x.md');
  assert.ok(piezas.length, 'sale');
  for (const p of piezas) {
    assert.match(p.text, /Lo usa AcmeCorp\./, `${p.pkg}: el freno ve lo que hay adentro del bloque interno`);
    assert.match(p.text, /sólo afuera/);
  }
});

test('Export_VersionFile_NameAndShape — el nombre del archivo de la versión y la forma de su número', () => {
  const ex = require(EXPORTAR);
  assert.strictEqual(ex.VERSION_FILE, 'version.json', 'el nombre del archivo, exportado: no se escribe en otro lado');
  // la forma del número, exportada: la usa quien lee el archivo
  assert.ok(ex.VERSION_SHAPE instanceof RegExp);
  for (const sano of ['2026.10.03.1', '2026.01.31.10', '1999.12.01.250']) assert.ok(ex.VERSION_SHAPE.test(sano), `${sano} tiene la forma`);
  const mal = [
    ['sin número de orden', '2026.10.03'],
    ['orden cero', '2026.10.03.0'],
    ['orden con cero adelante', '2026.10.03.01'],
    ['mes de un dígito', '2026.9.03.1'],
    ['mes 13', '2026.13.03.1'],
    ['la versión derivada (+sha7)', '2026.10.03+abc1234'],
    ['con un salto de línea', '2026.10.03.1\n'],
  ];
  for (const [que, version] of mal) assert.ok(!ex.VERSION_SHAPE.test(version), `${que}: no tiene la forma`);
});

// ── el archivo que dice cuál es el remoto público ───────────────────────────────────
// `scripts/setup/public-remotes.json` vive en su lugar con el nombre público ya puesto: con él, el programa de
// instalación reconoce un clon del público. Sale como cualquier archivo de la lista blanca (lo toma `scripts/**`), no por
// un sintético.
const REMOTOS = 'scripts/setup/public-remotes.json';

test('Export_PublicRemotes_ShipsWithThePublicName — el archivo en su lugar y la lista blanca que lo toma',
  () => {
    assert.ok(fs.existsSync(path.join(RAIZ, REMOTOS)), `falta ${REMOTOS}: el papel vive en su lugar`);
    const datos = JSON.parse(fs.readFileSync(path.join(RAIZ, REMOTOS), 'utf8'));
    assert.ok(Array.isArray(datos.remotes) && datos.remotes.length === 1, 'el contrato con el programa de instalación: una lista «remotes» con UN remoto');
    assert.match(datos.remotes[0], /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'el remoto es una URL de GitHub con el nombre puesto');
    assert.doesNotMatch(datos.remotes[0], /\{\{public-/, 'sin marcadores');
    const real = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'publishing', 'allowlist.json'), 'utf8'));
    const { coincide } = require(EXPORTAR);
    assert.ok(real.packages.core.arnes.in.some((g) => coincide(g, REMOTOS)), `un «in» del núcleo toma ${REMOTOS}`);
    assert.ok(!(real.synthetic || []).some((x) => x.target === REMOTOS), `${REMOTOS} no llega por un sintético: sale desde su lugar`);
    // y el generado de la versión, declarado con motivo
    const generado = (real.generated || []).find((x) => x.target === 'version.json');
    assert.ok(generado && String(generado.reason || '').trim(), 'la lista blanca declara version.json en «generated», con motivo');
    assert.doesNotThrow(() => require(EXPORTAR).validarLista(real, 'allowlist.json'));
  });

// ── el repo unido: UNA fuente física, dos lógicas partidas por ruta ─────────────────────────────
// El arnés y agent-skills pasan a ser un repo. La copia pública tiene que salir igual: el exportador lee un solo commit y
// lo parte por ruta (`agents/`, `skills/`, `packs/`, `.tycon/post-commit-ignore` y `.githooks/pre-commit-skills` son la
// fuente agent-skills; el resto, arnes). Con dos repos físicos —estas mismas pruebas de juguete— sigue andando igual.
const HARNESS_HOOK = '#!/usr/bin/env bash\n# pre-commit de mentira del arnés\nexit 0\n';
const SKILLS_HOOK = '#!/usr/bin/env bash\n# pre-commit de mentira de agent-skills\nexit 0\n';
// el despachador de un commit del repo unido anterior al control único (corría las dos partes)
const OLD_DISPATCHER = '#!/usr/bin/env bash\n# despachador de mentira: corre pre-commit-harness y pre-commit-skills\nexit 0\n';

test('Export_SplitHooks_Direct_PartAlreadyThere_OneControl_NothingToSplit', () => {
  const ex = require(EXPORTAR);
  assert.strictEqual(typeof ex.splitHooks, 'function', 'el exportador exporta splitHooks (su prueba fuerza el camino de error)');
  const b = (t) => ({ datos: Buffer.from(t, 'utf8') });
  const full = () => new Map([
    ['arnes/.githooks/pre-commit', b(OLD_DISPATCHER)],
    ['arnes/.githooks/pre-commit-harness', b(HARNESS_HOOK)],
    ['agent-skills/.githooks/pre-commit-skills', b(SKILLS_HOOK)],
  ]);
  // «ya sale»: una parte iría donde ya hay un pre-commit de esa fuente → NoPudo, no se pisa
  const pisada = full();
  pisada.set('agent-skills/.githooks/pre-commit', b('#!/usr/bin/env bash\n# otro\n'));
  assert.throws(() => ex.splitHooks(pisada, []), (e) => e instanceof ex.NoPudo && /split-hooks: agent-skills\/\.githooks\/pre-commit ya sale/.test(e.message));
  // una sola parte, directo: NoPudo nombrando la que falta
  for (const missing of ['arnes/.githooks/pre-commit-harness', 'agent-skills/.githooks/pre-commit-skills']) {
    const copia = full();
    copia.delete(missing);
    assert.throws(() => ex.splitHooks(copia, []), (e) => e instanceof ex.NoPudo && e.message.includes(missing.replace(/^[^/]+\//, '')), `sin ${missing}`);
  }
  // el control único (.githooks/pre-commit y .githooks/pre-commit-checks, los dos del arnés): no hay nada que partir
  const unico = new Map([['arnes/.githooks/pre-commit', b('#!/usr/bin/env bash\nexec .githooks/pre-commit-checks\n')], ['arnes/.githooks/pre-commit-checks', b(HARNESS_HOOK)]]);
  const ajustesUnico = [];
  ex.splitHooks(unico, ajustesUnico);
  assert.deepStrictEqual([[...unico.keys()].sort(), ajustesUnico], [['arnes/.githooks/pre-commit', 'arnes/.githooks/pre-commit-checks'], []]);
  // …salvo que el envoltorio salga sin la parte que ejecuta: NoPudo, no un pre-commit que llama a un archivo que no está
  const cojo = new Map([['arnes/.githooks/pre-commit', b('#!/usr/bin/env bash\nexec .githooks/pre-commit-checks\n')]]);
  assert.throws(() => ex.splitHooks(cojo, []), (e) => e instanceof ex.NoPudo && /no arnes\/\.githooks\/pre-commit-checks/.test(e.message));
  // un pre-commit suelto que no llama a ninguna parte (el de un commit viejo) sale como está
  const suelto = new Map([['arnes/.githooks/pre-commit', b(HARNESS_HOOK)]]);
  ex.splitHooks(suelto, []);
  assert.deepStrictEqual([...suelto.keys()], ['arnes/.githooks/pre-commit']);
  // los espejos: sin ningún pre-commit (una lista blanca que deja .githooks/ afuera) no hay nada que partir…
  const nada = new Map([['arnes/README.md', b('# x\n')]]);
  const ajustesNada = [];
  ex.splitHooks(nada, ajustesNada);
  assert.deepStrictEqual([[...nada.keys()], ajustesNada], [['arnes/README.md'], []]);
  // …y con las dos partes se parte, con un ajuste por archivo
  const sano = full();
  const ajustes = [];
  ex.splitHooks(sano, ajustes);
  assert.deepStrictEqual([...sano.keys()].sort(), ['agent-skills/.githooks/pre-commit', 'arnes/.githooks/pre-commit']);
  assert.strictEqual(sano.get('arnes/.githooks/pre-commit').datos.toString('utf8'), HARNESS_HOOK);
  assert.deepStrictEqual(ajustes.map((a) => a.archivo), ['arnes/.githooks/pre-commit', 'agent-skills/.githooks/pre-commit']);
});

// (T26) El exportador no trae la transformación que juntaba dos pre-commit con un despachador generado
test('T26 Export_NoMergedHooksTransform', () => {
  const ex = require(EXPORTAR);
  assert.ok(!ex.TRANSFORMACIONES.some((c) => c.nombre === 'merged-hooks'), 'la lista de transformaciones no nombra merged-hooks');
  assert.ok(ex.TRANSFORMACIONES.some((c) => c.nombre === 'split-hooks'), 'la de partir el pre-commit de un commit viejo sigue');
  assert.strictEqual(ex.PRE_COMMIT_DISPATCHER, undefined, 'el exportador no trae el texto de un despachador');
  const src = fs.readFileSync(EXPORTAR, 'utf8');
  assert.doesNotMatch(src, /const PRE_COMMIT_DISPATCHER\b/, 'el exportador no arma el despachador');
});

test.after(() => {
  for (const d of [...creados, plantilla && plantilla.dir]) if (d) fs.rmSync(d, { recursive: true, force: true });
});

// ── T58 — los dos guiones de entrada de la portada ────────────────────────────────────
// `get-harness.sh` y `get-harness.ps1` viven en `scripts/setup/`, con la dirección del repo público ya puesta (la misma
// que declara `scripts/setup/public-remotes.json`). Salen como cualquier archivo de la lista blanca, no por un sintético.
const ENTRY_SCRIPTS = ['scripts/setup/get-harness.sh', 'scripts/setup/get-harness.ps1'];
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

test('Export_GetHarness_InPlace_WithThePublicName — los dos guiones en su lugar, con el nombre declarado y sin sintético',
  () => {
    assert.ok(fs.existsSync(path.join(RAIZ, REMOTOS)), `falta ${REMOTOS}: el papel vive en su lugar`);
    const real = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'publishing', 'allowlist.json'), 'utf8'));
    const { coincide } = require(EXPORTAR);
    const publico = JSON.parse(fs.readFileSync(path.join(RAIZ, REMOTOS), 'utf8')).remotes[0].replace(/^https:\/\/github\.com\//, '');
    for (const g of ENTRY_SCRIPTS) {
      assert.ok(fs.existsSync(path.join(RAIZ, g)), `${g} existe en su lugar`);
      assert.ok(real.packages.core.arnes.in.some((x) => coincide(x, g)), `un «in» del núcleo toma ${g}`);
      assert.ok(!(real.synthetic || []).some((x) => x.target === g), `${g} no llega por un sintético`);
      const text = fs.readFileSync(path.join(RAIZ, g), 'utf8');
      assert.ok(text.includes(publico), `${g}: trae la dirección declarada (${publico})`);
      assert.doesNotMatch(text, /\{\{public-/, `${g}: sin marcadores`);
    }
    assert.ok(fs.readFileSync(path.join(RAIZ, ENTRY_SCRIPTS[1])).subarray(0, 3).equals(BOM), 'get-harness.ps1: con BOM UTF-8');
    assert.doesNotThrow(() => require(EXPORTAR).validarLista(real, 'allowlist.json'));
  });

// ══ T7 — la lista de transformados viaja en version.json ═════════════════════════════════
// Una máquina con la capa privada compara cada ruta pública con el commit interno: una con otro blob es, o un archivo
// que el exportador transformó, o uno de otra versión. Para distinguirlos, el version.json publicado trae `transformed`:
// las rutas PUBLICADAS cuyo blob difiere del interno en esa misma ruta, cada una con el nombre de su ajuste. La lista
// sale de lo que el exportador hizo en esa corrida (sus `ajustes` y los reemplazos, contra el blob interno), nunca de una
// lista escrita a mano. La mitad de mirror.js (la sincronización la escribe y `verify` la comprueba) está en mirror.test.js.

// ── una lista de convenciones mal escrita es una configuración rota
test('Exporter_ReaderConventions_Invalid_Exits2', () => {
  const fx = fixture();
  const malas = [
    { readerConventions: '.tycon/' },
    { readerConventions: [{ path: 'tasks/*.md', reason: 'glob' }] },
    { readerConventions: [{ path: '/abs', reason: 'absoluta' }] },
    { readerConventions: [{ path: 'a/../b', reason: 'con ..' }] },
    { readerConventions: [{ path: '.tycon/' }] },
  ];
  malas.forEach((extra, i) => {
    fx.config({ lista: { ...clonar(LISTA_BASE), ...extra } });
    // El exportador no arma; la lista se valida igual al clasificar
    const r = exportar(fx, ['--explain']);
    assert.strictEqual(r.code, 2, `${JSON.stringify(extra)} sale 2\n${r.err}\n${r.out}`);
    assert.match(`${r.err}${r.out}`, /readerConventions/);
  });
  assert.deepStrictEqual(temporales(fx), []);
});

// ── el exportador más rápido, con el mismo resultado ───────────────────────────────────
// Volver a calcular, para cada archivo, qué busca el atajo de cada par de reemplazo cuesta segundos de más sobre el
// núcleo real.
test('T45 Export_PairShortcut_ComputedOncePerPair — el atajo de los reemplazos contesta lo mismo que el cálculo de siempre, par por par y texto por texto', () => {
  const exp = require(EXPORTAR);
  const detector = require(DETECTOR);
  // el cálculo directo, tal cual: por cada forma, cada vez
  const asBefore = (par, lower) => par.formas.some((f) => !/^[\x20-\x7e]*$/.test(f.texto) || lower.includes(detector.partesDe(f.texto)[0].toLowerCase()));
  const pares = [
    { real: 'AcmeCorp', formas: [{ texto: 'AcmeCorp' }] },
    { real: 'acme', formas: [{ texto: 'acme' }, { texto: 'ACME Sociedad' }] },
    { real: 'Almacén', formas: [{ texto: 'Almacén' }] },
    { real: 'mixto', formas: [{ texto: 'Zeta' }, { texto: 'Ñandú' }] },
    { real: 'host', formas: [{ texto: 'srv-01.acme.example' }] },
  ];
  const textos = ['nada de eso', 'un AcmeCorp entero', 'sólo acme suelto', 'ACME-CORP partido', 'el almacen sin tilde', 'zeta en minúsculas', 'srv-01.acme.example y más', ''];
  for (const par of pares) {
    for (const t of textos) {
      const lower = t.toLowerCase();
      assert.strictEqual(exp.parPuedeEstar(par, lower), asBefore(par, lower), `${par.real} en «${t}»`);
      assert.strictEqual(exp.parPuedeEstar(par, lower), asBefore(par, lower), `${par.real} en «${t}», la segunda vez (ya calculado)`);
    }
  }
  // y de verdad se calcula una vez: después de la primera consulta, cambiar el texto de una forma ya no cambia la respuesta
  const par = { real: 'una-vez', formas: [{ texto: 'Primero' }] };
  assert.strictEqual(exp.parPuedeEstar(par, 'hay primero acá'), true);
  par.formas[0].texto = 'Otro';
  assert.strictEqual(exp.parPuedeEstar(par, 'hay primero acá'), true, 'lo que busca el atajo se calcula una vez por par');
});

// La historia entera de un repo no entra en el búfer de una sola salida de git: leerObjetos lee por tandas, y cada objeto
// sale igual que leído de una vez: también el vacío, el binario y el que solo ya pasa el tope.
test('Export_ReadObjects_InBatchesUnderTheCap', () => {
  const exp = require(EXPORTAR);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-tandas-'));
  try {
    const g = (...args) => spawnSync('git', ['-C', dir, '-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', ...args], { encoding: 'utf8' });
    assert.strictEqual(g('init', '-q').status, 0);
    const files = {
      'vacio.txt': Buffer.alloc(0),
      'corto.txt': Buffer.from('hola\n'),
      'binario.bin': Buffer.from([0, 10, 255, 10, 0]),
      'grande.txt': Buffer.from('x'.repeat(40)),
      'otro.txt': Buffer.from('chau\nchau\n'),
    };
    for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), data);
    assert.strictEqual(g('add', '.').status, 0);
    assert.strictEqual(g('commit', '-q', '-m', 'archivos').status, 0);
    const objs = Object.fromEntries(g('ls-tree', 'HEAD').stdout.trim().split('\n').map((l) => [l.split('\t')[1], l.split(' ')[2].split('\t')[0]]));
    const read = exp.leerObjetos({ dir }, Object.values(objs), { tope: 12 });
    for (const [name, data] of Object.entries(files)) assert.ok(Buffer.from(read.get(objs[name])).equals(data), name);
    assert.throws(() => exp.leerObjetos({ dir }, ['0'.repeat(40)], { tope: 12 }), /no devolvió el objeto/, 'un objeto que no está no se da por leído');
    // lo ya leído no se vuelve a pedir: sin el repo, la segunda lectura sale igual
    fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
    const again = exp.leerObjetos({ dir }, Object.values(objs), { tope: 12 });
    for (const [name, data] of Object.entries(files)) assert.ok(Buffer.from(again.get(objs[name])).equals(data), `${name}, de lo ya leído`);
    // las tandas: en orden, ninguna pasa el tope salvo la de un objeto solo, y ninguna vacía
    assert.deepStrictEqual(exp.partirEnTandas(['a', 'b', 'c', 'd', 'e'], [5, 0, 5, 40, 10], 12), [['a', 'b', 'c'], ['d'], ['e']]);
    assert.deepStrictEqual(exp.partirEnTandas(['a', 'b'], [40, 1], 12), [['a'], ['b']], 'el grande primero va solo');
    assert.deepStrictEqual(exp.partirEnTandas(['a', 'b'], [6, 6], 12), [['a', 'b']], 'justo el tope entra');
    assert.deepStrictEqual(exp.partirEnTandas([], [], 12), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── T36 · el exportador es un control: clasifica y no arma ──────────────────────────────────
// El repo público es la fuente y nadie arma una copia. Pedirle una al exportador sale 2 diciéndolo
// —con cualquiera de sus opciones de armado, también con --json—, sin escribir nada ni tocar las fuentes. La
// clasificación sigue: `--explain` clasifica el primer nivel (0) y `whatShips` sigue siendo la biblioteca de los frenos.
test('T36 Exporter_ClassifiesAndVerifiesOnly — pedirle la copia sale 2 sin escribir nada; --explain clasifica', () => {
  const fx = fixture();
  const antes = [fx.arnes, fx.skills].map((d) => gitFx(d, ['status', '--porcelain', '--untracked-files=all']));
  const pedidos = [
    ['--package', 'core', '--output', fx.salida('t36-a')],
    ['--package', 'core,bizuit', '--single-repo', '--output', fx.salida('t36-b')],
    ['--package', 'core,bizuit', '--single-repo', '--stamp-version', '2026.10.14.1', '--output', fx.salida('t36-c')],
    [],
  ];
  for (const args of pedidos) {
    const r = exportar(fx, args);
    assert.strictEqual(r.code, 2, `${args.join(' ') || '(sin opciones)'}: sale 2\n${r.err}${r.out}`);
    assert.match(r.err, /ya no arma la copia: el repo público es la fuente/, args.join(' '));
    const j = exportar(fx, [...args, '--json']);
    assert.strictEqual(j.code, 2);
    assert.deepStrictEqual(j.json && [j.json.resultado, /ya no arma la copia/.test(j.json.motivo)], [2, true], `--json: el motivo en el objeto\n${j.out}`);
  }
  assert.deepStrictEqual(fs.readdirSync(path.join(fx.dir, 'out')), [], 'no quedó ninguna copia, ni temporal, ni listado');
  assert.deepStrictEqual([fx.arnes, fx.skills].map((d) => gitFx(d, ['status', '--porcelain', '--untracked-files=all'])), antes, 'las fuentes, sin tocar');

  // el control sigue: el primer nivel clasificado, sin entradas sin clasificar
  const e = exportar(fx, ['--explain', '--json']);
  assert.strictEqual(e.code, 0, `${e.err}${e.out}`);
  assert.ok(e.json && e.json.primerNivel.length > 0, 'clasifica el primer nivel');
  assert.deepStrictEqual(e.json.sinClasificar, []);
  const ex = require(EXPORTAR);
  for (const f of ['whatShips', 'coincide', 'readPublicRepo', 'validarLista', 'primerNivel']) assert.strictEqual(typeof ex[f], 'function', `la biblioteca sigue trayendo ${f}`);
  const fuente = fs.readFileSync(EXPORTAR, 'utf8');
  for (const armado of ['function exportar(', 'function commitear(', 'function escribirListado(', 'function regenerarCodex(']) {
    assert.ok(!fuente.includes(armado), `el código que armaba la copia ya no está (${armado})`);
  }
});
