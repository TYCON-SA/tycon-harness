'use strict';
/**
 * go-pack.test.js — el paquete de revisores de Go (packs/go/, fila A478): el primero que trae el núcleo, apagado hasta que
 * la organización lo activa con `packs.default`.
 *
 * POR QUÉ. Go anda en la puerta de pruebas y en los revisores generales, pero nadie mira sus convenciones (errores que se
 * pierden, un context.Context que se corta, goroutines sin salida). Una organización lo pidió; el paquete lo arma el
 * arnés para que no lo copie cada una.
 *
 * QUÉ MIDE.
 *   - El paquete es válido y trae un revisor condicional con el prefijo GO.
 *   - Corre con un `.go` o con `go.mod`, y no con un `.ts`; apagado (packs.default none) no corre.
 *   - Cada regla del catálogo del revisor tiene un caso que la tiene que marcar y otro que no, con un par canario.
 *   - El catálogo del paquete (guides/advisor-rules-catalog.md) trae una fila por regla, y el lector del arnés la ve.
 *   - El corredor del examen lista exactamente sus casos.
 *   - Ningún archivo nombra un cliente: lo revisa el detector de publicación en la CI.
 *
 * Correr:   node --test scripts/tests/go-pack.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const PACKS = path.join(ROOT, 'packs');
const PACK = path.join(PACKS, 'go');
const PIPELINE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js');
const RUNNER = path.join(ROOT, 'scripts', 'controls-bench', 'advisor-runner.js');
const AGENT = 'go-reviewer';

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

/** El ambiente de una corrida aislada: otro HOME, sin sesión, sin variables del arnés de quien corre la prueba. */
function isolatedEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(TYCON_|CLAUDE_|CODEX_|GIT_)/.test(k) || k === 'NODE_TEST_CONTEXT') continue;
    env[k] = v;
  }
  return Object.assign(env, { HOME: tmp('go-pack-home-') }, extra);
}

const rulesOf = () => {
  const md = fs.readFileSync(path.join(PACK, 'agents', `${AGENT}.md`), 'utf8');
  return [...md.matchAll(/^\|\s*\*\*(GO-[CW]\d+)\*\*\s*\|/gm)].map((m) => m[1]);
};
const exam = () => JSON.parse(fs.readFileSync(path.join(PACK, 'exam', `${AGENT}.json`), 'utf8'));

/** Los revisores que `pipeline.js advisors` elige para un repo de juguete con un solo archivo cambiado. */
function advisorsFor(file, packsDefault = 'go') {
  const repo = tmp('go-pack-repo-');
  spawnSync('git', ['init', '-q', repo], { env: isolatedEnv() });
  fs.mkdirSync(path.join(repo, path.dirname(file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), file.endsWith('.go') ? 'package x\n' : 'x\n');
  const r = spawnSync(process.execPath, [PIPELINE, 'advisors', '--repo', repo, '--files', file], {
    encoding: 'utf8',
    env: isolatedEnv({ TYCON_PACKS_DIR: PACKS, TYCON_PACKS_DEFAULT: packsDefault, TYCON_AGENTS_DIR: path.join(ROOT, 'agents') }),
  });
  assert.strictEqual(r.status, 0, `pipeline.js advisors salió ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout).all;
}

test('GoPack_Valido: un revisor condicional, con prefijo GO', () => {
  const { validateTree } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'packs.js'));
  const nucleo = fs.readdirSync(path.join(ROOT, 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  assert.deepStrictEqual(validateTree({ packsDir: PACKS, agentsDir: path.join(ROOT, 'agents'), nucleo }), []);
  const pack = JSON.parse(fs.readFileSync(path.join(PACK, 'pack.json'), 'utf8'));
  assert.strictEqual(pack.name, 'go');
  assert.deepStrictEqual(pack.reviewers.map((r) => r.agent), [AGENT]);
  const [r] = pack.reviewers;
  assert.strictEqual(r.group, 'condicional');
  assert.deepStrictEqual(r.prefixes, ['GO']);
  for (const k of ['when', 'surface', 'depth']) assert.ok(r[k], `declara ${k}`);
  // la descripción del revisor entra en el tope de los agentes (agent-descriptions.test.js)
  const desc = (fs.readFileSync(path.join(PACK, 'agents', `${AGENT}.md`), 'utf8').match(/^description: (.*)$/m) || [])[1] || '';
  assert.ok([...desc].length <= 200, `descripción de ${[...desc].length} caracteres`);
});

test('GoPack_CuandoCorre: con un .go; no con go.mod solo, ni con .ts, ni apagado', () => {
  assert.ok(advisorsFor('internal/orders/service.go').includes(AGENT), 'un .go');
  assert.ok(advisorsFor('cmd/api/main_test.go').includes(AGENT), 'una prueba de Go');
  // un cambio sólo de go.mod o go.sum: ninguna regla mira ahí
  assert.ok(!advisorsFor('go.mod').includes(AGENT), 'go.mod solo no');
  assert.ok(!advisorsFor('services/api/go.sum').includes(AGENT), 'go.sum solo no');
  // `all` lo incluye: es lo que la organización elige al prender todos los instalados
  assert.ok(advisorsFor('internal/orders/service.go', 'all').includes(AGENT), 'con all');
  assert.ok(!advisorsFor('src/main.ts').includes(AGENT), 'un .ts no');
  assert.ok(!advisorsFor('internal/orders/service.go', 'none').includes(AGENT), 'apagado no corre');
});

test('GoPack_Examen_DosCasosPorRegla', () => {
  const rules = rulesOf();
  assert.ok(rules.length >= 7, `el catálogo del revisor trae sus reglas: ${rules.join(', ')}`);
  const e = exam();
  assert.strictEqual(e.advisor, AGENT);
  assert.ok(e.prompt_template && e.prompt_template.includes('{files}'), 'prompt_template con {files}');
  for (const rule of rules) for (const type of ['must-flag', 'must-not-flag']) {
    assert.ok(e.cases.some((c) => c.rule === rule && c.type === type), `falta un caso ${type} de ${rule}`);
  }
  const canarios = e.cases.filter((c) => c.canario === true);
  assert.deepStrictEqual([...new Set(canarios.map((c) => c.type))].sort(), ['must-flag', 'must-not-flag'], 'par canario');
  const ids = new Set();
  for (const c of e.cases) {
    assert.ok(!ids.has(c.id), `id repetido: ${c.id}`); ids.add(c.id);
    assert.ok(rules.includes(c.rule), `${c.id} nombra una regla del catálogo`);
    assert.ok(c.files && Object.keys(c.files).length, `${c.id} trae sus archivos`);
    for (const f of Object.keys(c.files)) assert.ok(!path.isAbsolute(f) && !f.includes('..'), `${c.id}: ${f} queda en su carpeta`);
  }
});

test('GoPack_Catalogo: una fila por regla, y el lector del arnés la ve', () => {
  const md = fs.readFileSync(path.join(PACK, 'guides', 'advisor-rules-catalog.md'), 'utf8');
  assert.match(md, /^## .+ \(paquete go\) — `go-reviewer`$/m, 'la sección del revisor con su paquete');
  const filas = [...md.matchAll(/^\|\s*\*\*(GO-[CW]\d+)\*\*\s*\|/gm)].map((m) => m[1]);
  assert.deepStrictEqual([...filas].sort(), [...rulesOf()].sort(), 'las mismas reglas que el revisor');
  const { leer } = require(path.join(ROOT, 'scripts', 'lib', 'rules-catalog.js'));
  const r = leer();
  assert.strictEqual(r.estado, 'medido', r.motivo);
  const delRevisor = new Set(r.lista.filter((x) => x.dueno === AGENT).map((x) => x.regla));
  for (const id of rulesOf()) assert.ok(delRevisor.has(id), `el lector ve ${id} con su dueño`);
  // es una regla de un paquete: no cuenta en los números del catálogo del núcleo
  assert.ok(!(r.duenos_de_paquetes_ausentes || []).includes(AGENT), 'el paquete está en el árbol');
});

test('GoPack_Runner_ListaSusCasos', () => {
  const r = spawnSync(process.execPath, [RUNNER, '--pack', PACK, '--list'], { encoding: 'utf8', env: isolatedEnv() });
  assert.strictEqual(r.status, 0, r.stderr);
  const listados = [...r.stdout.matchAll(/^(\S+) :: (\S+) \[/gm)].map((m) => `${m[1]}::${m[2]}`).sort();
  assert.deepStrictEqual(listados, exam().cases.map((c) => `${AGENT}::${c.id}`).sort());
});
