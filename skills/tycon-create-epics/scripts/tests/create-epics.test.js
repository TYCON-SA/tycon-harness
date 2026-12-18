'use strict';

/**
 * create-epics.test.js — las épicas del arnés (`tycon-create-epics`), derivada de `bmad-create-epics-and-stories`.
 *
 * Lo que no se puede perder:
 *   - La skill no escribe archivos de historia, como BMAD 6: deja el mapa de épicas con cada
 *     historia y la anota `backlog` en el estado del sprint; `tycon-create-story` la toma de ahí y escribe su archivo.
 *     El mapa no pisa el índice generado.
 *   - El número: el comando que la skill manda correr, tal como está escrito en el paso 3, no repite el número de una
 *     historia que la sesión acaba de escribir, en las carpetas de historias que usan los productos.
 *   - Lo que deja la skill, armado con su propio formato, lo reconoce `tycon-create-story` (modo epics), y el mapa no es
 *     una historia para el lint.
 *   - La búsqueda de documentos, tal como está escrita en el paso 1, encuentra el PRD, la arquitectura y la UX donde los
 *     deja BMAD 7 (con y sin iniciativa) y donde los dejaba BMAD 6.
 *   - No depende de BMAD, no nombra skills que la 7 borró, y el origen y la licencia quedan acreditados.
 *
 * Todo corre sobre los archivos del árbol y en carpetas temporales: nunca toca la casa de quien la corre.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SKILL = path.resolve(__dirname, '..', '..');
const RAIZ = path.resolve(SKILL, '..', '..');
const LINT = path.join(RAIZ, 'scripts', 'lib', 'lint-story-frontmatter.js');
const STORY_NUMBER_DIR = path.join(RAIZ, 'skills', 'tycon-create-story');
const { globToRegex, globToRegexSource } = require(path.join(RAIZ, 'scripts', 'lib', 'glob-to-regex.js'));
const leer = (...p) => fs.readFileSync(path.join(SKILL, ...p), 'utf8');
const existe = (...p) => fs.existsSync(path.join(SKILL, ...p));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `epicas-${p}-`));
const pasos = () => fs.readdirSync(path.join(SKILL, 'steps')).map((s) => path.join('steps', s));

/** El bloque de código que sigue a un marcador `<!-- nombre -->` en un archivo de la skill. */
function bloque(rel, marca) {
  const m = new RegExp(`<!-- ${marca} -->\\s*\`\`\`[a-z]*\\n([\\s\\S]*?)\\n\\s*\`\`\``).exec(leer(rel));
  assert.ok(m, `${rel} tiene que traer el bloque <!-- ${marca} -->`);
  return m[1];
}

// Las variables que git les pasa a sus ganchos (GIT_DIR y compañía) no llegan a los repos de juguete de esta prueba: con
// ellas heredadas, los git de abajo y el comando del paso 3 caían sobre otra copia (el ambiente de un gancho, o una
// revisión que las exportó para imitarlo)
for (const k of require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js')).DEL_PADRE) delete process.env[k];

const GIT_ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', ...args], { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

const HISTORIA = (n, titulo) => `---\nepic: 1\nstory: "${n}"\ntitle: "${titulo}"\nstatus: draft\n---\n\n# ${titulo}\n`;

test('T1 la skill existe con su nombre y la piden en castellano', () => {
  assert.ok(existe('SKILL.md'), 'falta skills/tycon-create-epics/SKILL.md');
  const s = leer('SKILL.md');
  assert.match(s, /^---\nname: tycon-create-epics\n/);
  assert.match(s, /épicas/i, 'la descripción tiene que reconocer un pedido en castellano («armá las épicas»)');
  assert.match(s, /\.\/workflow\.md/);
});

test('T2 origen y licencia acreditados: LICENSE de BMad sin cambios, NOTICE con commit y ruta', () => {
  assert.match(leer('LICENSE'), /MIT License[\s\S]*Copyright \(c\) 2025 BMad Code, LLC/);
  const n = leer('NOTICE.md');
  assert.match(n, /31ae226bb43f8435352562edf6d94839dd3119dd/);
  assert.match(n, /src\/bmm-skills\/3-solutioning\/bmad-create-epics-and-stories/);
  const manifiesto = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'publishing', 'third-party-skills.json'), 'utf8'));
  const d = manifiesto.derived.find((e) => e.target === 'skills/tycon-create-epics');
  assert.ok(d, 'el manifiesto de terceros no tiene la entrada derived de skills/tycon-create-epics');
  assert.equal(d.based_on.commit, '31ae226bb43f8435352562edf6d94839dd3119dd');
  assert.equal(d.license, 'MIT');
  assert.match(fs.readFileSync(path.join(RAIZ, 'NOTICE'), 'utf8'), /^\* skills\/tycon-create-epics — /m);
});

test('T3 el número, con el comando del paso 3, no repite una historia recién escrita', () => {
  const comando = bloque(path.join('steps', 'step-03-create-stories.md'), 'story-number');
  for (const carpeta of ['specs/stories', 'specs/producto', '_bmad-output/implementation-artifacts', 'stories', 'specs']) {
    const base = tmp('numero');
    const remoto = path.join(base, 'remoto.git');
    const repo = path.join(base, 'repo');
    git(base, 'init', '-q', '--bare', remoto);
    git(base, 'clone', '-q', remoto, repo);
    const dir = path.join(repo, carpeta);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'story-1.1-registro.md'), HISTORIA('1.1', 'Registro'));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'base');
    git(repo, 'push', '-q', 'origin', 'HEAD:main');
    // lo que la sesión acaba de anotar, sin commitear: la historia 1.2 sólo existe como renglón `backlog`
    fs.writeFileSync(path.join(dir, 'sprint-status.yaml'), 'development_status:\n  epic-1: in-progress\n  1-1-registro: done\n  1-2-ingreso: backlog\n');
    const linea = comando
      .replace("<this skill's directory>", SKILL)
      .replace('{stories_repo}', repo).replace('{N}', '1').replace('{stories_rel}', carpeta);
    const argv = linea.match(/"[^"]*"|\S+/g).map((a) => a.replace(/^"|"$/g, ''));
    assert.equal(argv[0], 'node');
    const r = spawnSync(process.execPath, argv.slice(1), { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 0, `${carpeta}: ${r.stdout}${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).next, '1.3', `${carpeta}: el número repetiría una historia reservada en el estado del sprint`);
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('T3b con GIT_DIR heredado de un repo ajeno, T3 no lo toca', () => {
  // 🔴 rojo: con el ambiente de un gancho de git (GIT_DIR apuntando a otra copia), los git de T3 caían sobre esa copia:
  // un commit «base» que borra el árbol y un push a su main. Pasó en una revisión, el 1/12
  const base = tmp('ajeno');
  const ajeno = path.join(base, 'ajeno');
  fs.mkdirSync(ajeno);
  git(ajeno, 'init', '-q');
  fs.writeFileSync(path.join(ajeno, 'propio.txt'), 'de la persona\n');
  git(ajeno, 'add', '-A');
  git(ajeno, 'commit', '-q', '-m', 'lo de la persona');
  const antes = git(ajeno, 'rev-parse', 'HEAD').trim();
  const lectura = { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: base } };
  try {
  // como en la revisión (sólo GIT_DIR) y como en un gancho desde una copia de trabajo (con GIT_WORK_TREE)
  for (const extra of [{ GIT_DIR: path.join(ajeno, '.git') }, { GIT_DIR: path.join(ajeno, '.git'), GIT_WORK_TREE: ajeno }]) {
    const env = { ...process.env, ...extra };
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, ['--test', '--test-name-pattern', '^T3 el número', __filename], { env, encoding: 'utf8' });
    const quien = Object.keys(extra).join(' y ');
    // si T3 cambia de nombre, el hijo no corre ninguna prueba y sale 0: eso no es un verde
    assert.match(r.stdout, /^ℹ tests 1$/m, `el hijo tiene que correr T3, y sólo T3:\n${r.stdout.slice(-400)}`);
    assert.equal(execFileSync('git', ['-C', ajeno, 'rev-parse', 'HEAD'], lectura).trim(), antes, `con ${quien}, T3 commiteó sobre el repo ajeno:\n${r.stdout.slice(-800)}`);
    assert.equal(execFileSync('git', ['-C', ajeno, 'ls-files'], lectura).trim(), 'propio.txt', `con ${quien}, el índice del repo ajeno cambió`);
    assert.equal(r.status, 0, `con ${quien}, T3 tiene que pasar igual:\n${r.stdout.slice(-800)}${r.stderr.slice(-400)}`);
  }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('T4 lo que deja la skill (mapa, estado y registro) lo toma tycon-create-story en las formas de repo de los productos', () => {
  const formato = bloque(path.join('steps', 'step-03-create-stories.md'), 'story-format');
  const historia = (n, titulo) => formato.replace('{N}.{M}', n).replace('{story_title}', titulo)
    .replace('{user_type}', 'visitante').replace('{capability}', 'registrarme').replace('{value_benefit}', 'tener cuenta')
    .replace('{precondition}', 'un email nuevo').replace('{action}', 'completo el formulario')
    .replace('{expected_outcome}', 'la cuenta queda creada').replace('{additional_criteria}', 'recibo un email');
  const mapa = `# acme - Epic Breakdown\n\n## Epic 1: Cuentas\n\n${historia('1.1', 'Registro con email')}\n\n${historia('1.2', 'Ingreso')}\n`;
  const p3 = leer('steps', 'step-03-create-stories.md');
  assert.match(p3, /`\{N\}-\{M\}-\{slug\}: backlog`/, 'el paso 3 tiene que anotar cada historia como backlog');
  assert.match(p3, /Never write a story file/);
  const entrada = JSON.parse(bloque(path.join('steps', 'step-03-create-stories.md'), 'epic-maps'));
  const formas = [
    { nombre: 'todo en specs/', mapa: 'specs/planning-artifacts/epics.md', rel: 'specs' },
    { nombre: 'historias en specs/epics/stories', mapa: 'specs/planning-artifacts/epics.md', rel: 'specs/epics/stories', antes: true },
    { nombre: 'BMAD 7 con la salida fuera del repo (el mapa queda dentro)', mapa: 'specs/planning-artifacts/epic-map-cuentas.md', rel: 'specs', prdAfuera: true },
    { nombre: 'índice generado', mapa: 'specs/epic-map-cuentas.md', rel: 'specs', generado: true },
  ];
  for (const f of formas) {
    const padre = tmp('salida');
    const d = path.join(padre, 'acme');
    try {
      const poner = (rel, texto) => { const a = path.resolve(d, rel); fs.mkdirSync(path.dirname(a), { recursive: true }); fs.writeFileSync(a, texto); };
      poner(f.mapa, mapa);
      if (f.prdAfuera) poner('../_bmad-output/initiative-cuentas/prd-cuentas/prd-cuentas.md', '# PRD\n');
      if (f.antes) poner(`${f.rel}/story-1.0-base.md`, HISTORIA('1.0', 'Base'));
      if (!f.generado) poner(`${f.rel}/sprint-status.yaml`, 'development_status:\n  epic-1: backlog\n  1-1-registro-con-email: backlog\n  1-2-ingreso: backlog\n');
      const e = JSON.parse(JSON.stringify(entrada)
        .replace('{epic_map relative to stories_repo}', f.mapa).replace(/\{stories_rel\}/g, f.rel));
      if (f.generado) e.sprint_status = null;
      poner('.tycon/epic-maps.jsonl', `${JSON.stringify(e)}\n`);
      const r = spawnSync(process.execPath, [path.join(STORY_NUMBER_DIR, 'scripts', 'story-without-bmad.js'), 'mode', '--repo', d, '--this-repo'], { encoding: 'utf8', env: { ...process.env, HOME: padre, USERPROFILE: padre } });
      assert.equal(r.status, 0, `${f.nombre}: ${r.stderr}`);
      const out = JSON.parse(r.stdout);
      assert.equal(out.mode, 'epics', `${f.nombre}: tycon-create-story no ve las historias del mapa: ${r.stdout}`);
      assert.deepEqual(out.backlog, ['1-1-registro-con-email', '1-2-ingreso'], f.nombre);
      // el mapa no es una historia para el arnés: el lint no lo revisa como tal
      const l = spawnSync(process.execPath, [LINT, path.resolve(d, f.mapa)], { encoding: 'utf8', cwd: d });
      assert.equal(l.status, 0, `${l.stdout}${l.stderr}`);
      assert.match(`${l.stdout}${l.stderr}`, /0 revisadas/);
    } finally { fs.rmSync(padre, { recursive: true, force: true }); }
  }
});

/** `**\/` = de cero a tres carpetas; `*` = cualquier cosa dentro de un nombre; `!x` al final = sin carpetas que sigan `x`. */
function buscar(raiz, patronEntero) {
  const [patron, excluir] = patronEntero.split(/\s+!/);
  // la exclusión busca dentro de la ruta (una carpeta con ese nombre, a cualquier altura): el texto sin anclas
  const fuera = excluir ? new RegExp(`(^|/)${globToRegexSource(excluir)}(/|$)`) : null;
  const partes = patron.split('/');
  const out = [];
  const paso = (dir, i) => {
    if (i === partes.length) return;
    const p = partes[i];
    let entradas = [];
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    if (p === '**') {
      paso(dir, i + 1);
      const hondo = (d, n) => {
        if (n === 0) return;
        let es = [];
        try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
        for (const e of es) if (e.isDirectory()) { paso(path.join(d, e.name), i + 1); hondo(path.join(d, e.name), n - 1); }
      };
      hondo(dir, 3);
      return;
    }
    const re = globToRegex(p);
    for (const e of entradas) {
      if (!re.test(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (i === partes.length - 1) { if (e.isFile()) out.push(abs); } else if (e.isDirectory()) paso(abs, i + 1);
    }
  };
  paso(raiz, 0);
  return fuera ? out.filter((f) => !fuera.test(path.relative(raiz, f).split(path.sep).join('/'))) : out;
}

function busqueda() {
  const reglas = {};
  for (const linea of bloque(path.join('steps', 'step-01-validate-prerequisites.md'), 'doc-search').split('\n')) {
    const m = /^([a-z-]+):\s*(.*)$/.exec(linea.trim());
    if (m) reglas[m[1]] = m[2].split('|').map((s) => s.trim().replace(/^\{planning_artifacts\}\//, ''));
  }
  return (raiz, tipo) => {
    for (const p of reglas[tipo] || []) { const r = buscar(raiz, p); if (r.length) return r; }
    return [];
  };
}

test('T20 buscar convierte los comodines con la función común: `?` es un carácter y `!x` deja afuera las carpetas `x` @story-10.32 @ac-18', () => {
  const d = tmp('comodines');
  try {
    const w = (rel) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), ''); };
    for (const rel of ['docs/prd.md', 'docs/pro.md', 'docs/pr.md', 'docs/prdx.md', 'a/node_modules/b/prd.md', 'a/node_modules_viejo/prd.md']) w(rel);
    const rel = (lista) => lista.map((f) => path.relative(d, f).split(path.sep).join('/')).sort();
    assert.deepEqual(rel(buscar(d, 'docs/pr?.md')), ['docs/prd.md', 'docs/pro.md'], '`?` pide un carácter: ni pr.md ni prdx.md');
    assert.deepEqual(rel(buscar(d, '**/prd.md !node_modules')), ['a/node_modules_viejo/prd.md', 'docs/prd.md'], 'la exclusión busca la carpeta dentro de la ruta, por su nombre entero');
    assert.deepEqual(rel(buscar(d, '**/prd.md !node_module?')), ['a/node_modules_viejo/prd.md', 'docs/prd.md'], 'el `?` de la exclusión también es un carácter');
    assert.deepEqual(rel(buscar(d, '**/prd.md')).length, 3);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('T5 la búsqueda del paso 1 encuentra los documentos de BMAD 7 (con y sin iniciativa) y los de BMAD 6', () => {
  const encontrar = busqueda();
  const casos = {
    'BMAD 7 sin iniciativa': ['prd-turnos/prd-turnos.md', 'arch-spine-turnos/arch-spine-turnos.md', 'ux-quick-panel/EXPERIENCE.md'],
    'BMAD 7 con iniciativa': ['initiative-turnos/prd-turnos/prd-turnos.md', 'initiative-turnos/arch-turnos/arch-turnos.md', 'initiative-turnos/ux-turnos/DESIGN.md'],
    'BMAD 6': ['prd.md', 'architecture.md', 'ux-design-specification.md'],
  };
  for (const [nombre, [prd, arq, ux]] of Object.entries(casos)) {
    const raiz = tmp('docs');
    for (const f of [prd, arq, ux]) { fs.mkdirSync(path.dirname(path.join(raiz, f)), { recursive: true }); fs.writeFileSync(path.join(raiz, f), '# doc\n'); }
    const rel = (fs_) => fs_.map((f) => path.relative(raiz, f).split(path.sep).join('/'));
    assert.deepEqual(rel(encontrar(raiz, 'prd')), [prd], `${nombre}: PRD`);
    assert.deepEqual(rel(encontrar(raiz, 'architecture')), [arq], `${nombre}: arquitectura`);
    assert.deepEqual(rel(encontrar(raiz, 'ux')), [ux], `${nombre}: UX`);
    fs.rmSync(raiz, { recursive: true, force: true });
  }
  // el PRD de una épica no se confunde con el de la iniciativa
  const raiz = tmp('docs-epica');
  for (const f of ['initiative-x/prd-x/prd-x.md', 'initiative-x/epic-a/prd-epic-a/prd-epic-a.md']) {
    fs.mkdirSync(path.dirname(path.join(raiz, f)), { recursive: true });
    fs.writeFileSync(path.join(raiz, f), '# doc\n');
  }
  const rel = (fs_) => fs_.map((f) => path.relative(raiz, f).split(path.sep).join('/'));
  assert.deepEqual(rel(encontrar(raiz, 'prd')), ['initiative-x/prd-x/prd-x.md'], 'el PRD de la iniciativa, sin el de la épica');
  assert.deepEqual(rel(encontrar(raiz, 'epic-prd')), ['initiative-x/epic-a/prd-epic-a/prd-epic-a.md']);
  fs.rmSync(raiz, { recursive: true, force: true });
});

test('T6 no depende de BMAD, y el mapa de épicas no pisa el índice generado ni un mapa que ya existe', () => {
  const w = leer('workflow.md');
  for (const clave of ['_bmad/config.toml', '_bmad/bmm/config.yaml', 'active_initiative', 'git config user.name', 'stories_rel']) assert.ok(w.includes(clave), `workflow.md: falta ${clave}`);
  const p1 = leer('steps', 'step-01-validate-prerequisites.md');
  assert.match(p1, /never `\{stories_repo\}\/specs\/epics\.md`/);
  assert.match(p1, /epics-intro\.md/);
  assert.match(p1, /never overwrite it/);
  assert.match(p1, /`story_index` is `manual` and `\{epic_map_dir\}\/epics\.md` does not exist\*\*: `\{epic_map_dir\}\/epics\.md`/, 'el paso 1 tiene que nombrar el mapa');
  assert.match(p1, /highest epic number already used, plus one/);
  assert.match(p1, /It always lives inside `\{stories_repo\}`/, 'el mapa se versiona con el repo de historias');
  // el renglón del registro se escribe al iniciar el mapa: así otra sesión ve la épica mientras ésta la diseña
  assert.match(p1.replace(/\s+/g, ' '), /Right after initializing `\{epic_map\}`, record it in `\{stories_repo\}\/\.tycon\/epic-maps\.jsonl`/);
  assert.doesNotMatch(leer('steps', 'step-03-create-stories.md'), /with the first story of the run, add one line/);
  // límite anotado: dos máquinas que eligen el número en el mismo minuto no se ven; el paso lo dice
  assert.match(p1.replace(/\s+/g, ' '), /If another person or another session, even on this same machine, is creating epics in this repo, agree on the epic numbers/);
  assert.match(p1.replace(/\s+/g, ' '), /If its `epic_in_use` is `true`, another branch or worktree already has that epic/);
  assert.match(leer('steps', 'step-03-create-stories.md'), /date -u \+%Y-%m-%dT%H:%M:%SZ/, 'la fecha sale del reloj, no de memoria');
  assert.match(leer('steps', 'step-03-create-stories.md').replace(/\s+/g, ' '), /is only information: nothing is decided by it/);
  assert.match(leer('steps', 'step-03-create-stories.md').replace(/\s+/g, ' '), /never add a second line for the same map/);
  // la carpeta del mapa se resuelve ANTES de mirar si existe epics.md: si no, se miraría afuera y se pisaría el de adentro
  const carpeta = p1.indexOf('**First, the folder of the epic map, `{epic_map_dir}`.');
  const eleccion = p1.indexOf('**Then choose `{epic_map}`:**');
  assert.ok(carpeta >= 0 && eleccion > carpeta, 'la carpeta del mapa va antes de elegir el archivo');
  const vinetas = p1.slice(eleccion, p1.indexOf('**Epic numbers.**'));
  assert.doesNotMatch(vinetas, /\{planning_artifacts\}\/(epics|epic-map)/, 'las viñetas miran {epic_map_dir}, no {planning_artifacts}');
  assert.match(vinetas, /`\{epic_map_dir\}\/epics\.md` exists\*\*: never overwrite it/);
  // nadie escribe `{planning_artifacts}/epics.md` fuera de la elección del paso 1
  for (const f of pasos()) {
    const usos = leer(f).split('\n').filter((l) => l.includes('{planning_artifacts}/epics.md'));
    if (f.endsWith('step-01-validate-prerequisites.md')) assert.ok(usos.every((l) => /story_index|exists|new epics/.test(l)), `${f}: ${usos.join(' | ')}`);
    else assert.deepEqual(usos, [], `${f} escribe epics.md sin pasar por la elección del paso 1`);
  }
  // las historias viven en el mapa: la plantilla trae su bloque
  assert.match(leer('templates', 'epics-template.md'), /### Story \{\{N\}\}\.\{\{M\}\}/);
});

test('T7 no nombra skills que BMAD 7 borró, y los menús optativos tienen su condición', () => {
  for (const f of ['SKILL.md', 'workflow.md', ...pasos()]) {
    assert.doesNotMatch(leer(f), /bmad-help|bmad-create-epics-and-stories|bmad-create-story\b/, `${f} nombra una skill que la 7 ya no trae`);
  }
  for (const f of pasos()) {
    const t = leer(f);
    if (/\[A\] Advanced Elicitation/.test(t)) assert.match(t, /only when that skill is installed/, `${f}: el menú ofrece skills que pueden no estar`);
  }
});

// Los textos de `raiz` que nombran la skill de épicas de BMAD.
// Se recorre el árbol con fs, no con git: el árbol que arma la validación es una carpeta suelta, sin `.git`, y un
// archivo nuevo todavía sin agregar también cuenta. El freno de historias la sigue nombrando a propósito: la de BMAD 6
// se reparte hasta que llegue la 7, y la nuestra no escribe archivos de historia.
function nombranLaDeBmad(raiz) {
  const fuera = new Set(['skills/tycon-create-epics', 'scripts/publishing/third-party-skills.json', 'skills/tycon-pipeline/scripts/lib/story-skill-gate.js']);
  const hallados = [];
  const recorrer = (rel) => {
    if (fuera.has(rel) || /(^|\/)(tests|node_modules|fixtures|\.git)(\/|$)/.test(rel) || /^skills\/bmad-[^/]*$/.test(rel)) return;
    const abs = path.join(raiz, rel);
    let st;
    // sin seguir enlaces: la HOME de prueba de la CI vive en `.advisors/` del clon y enlaza a las skills, entre ellas las de BMAD
    try { st = fs.lstatSync(abs); } catch (_) { return; }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) { for (const n of fs.readdirSync(abs)) recorrer(rel ? `${rel}/${n}` : n); return; }
    if (!/\.(md|js|cjs|mjs|ts|py|json|ya?ml|toml|html|sh|ps1|txt)$/.test(rel) || st.size > 2 * 1024 * 1024) return;
    const texto = fs.readFileSync(abs, 'utf8');
    if (texto.includes('bmad-create-epics-and-stories')) hallados.push(rel);
  };
  // todo el árbol menos las carpetas de trabajo; las skills de BMAD 6 (skills/bmad-*) son de terceros y se reparten tal cual
  const publicadas = fs.readdirSync(raiz).filter((n) => !['.git', 'node_modules', '.claude', '.tycon', '.advisors'].includes(n));
  for (const p of publicadas) recorrer(p);
  // en el árbol armado de los nocturnos, sólo lo que viaja al público: las historias y notas del privado no se publican
  const viaja = require(path.join(RAIZ, 'scripts', 'publishing', 'internal-history.js')).travels(raiz);
  return hallados.filter((rel) => viaja(rel));
}

test('T8 los textos que se publican no mandan a la skill de épicas de BMAD', () => {
  const hallados = nombranLaDeBmad(RAIZ);
  assert.ok(fs.existsSync(path.join(RAIZ, 'skills', 'tycon-create-story')), 'el recorrido tiene que estar mirando el árbol del arnés');
  assert.deepEqual(hallados, [], `textos que todavía nombran la skill de BMAD:\n${hallados.join('\n')}`);
});

test('T8b en el árbol armado, un texto sólo del privado que nombra la skill de BMAD no cuenta; uno del público sí', (t) => {
  // 🔴 rojo: las historias y notas del privado (specs/, tasks/), que no se publican, ponían roja la noche
  const { overlayLab } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'overlay-lab.js'));
  const lab = overlayLab({
    privado: { 'tasks/nota.md': 'bmad-create-epics-and-stories\n', 'specs/story-1.md': 'bmad-create-epics-and-stories\n' },
    publico: { 'guides/g.md': 'bmad-create-epics-and-stories\n', 'guides/otra.md': 'nada\n' },
  });
  t.after(lab.cleanup);
  assert.deepEqual(nombranLaDeBmad(lab.root), ['guides/g.md']);
});
