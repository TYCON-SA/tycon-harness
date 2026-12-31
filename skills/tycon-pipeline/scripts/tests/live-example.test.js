#!/usr/bin/env node
'use strict';
// live-example.test.js — cómo se ve una página antes de un cambio y cómo se ve ahora (lib/live-example.js).
//
// Por qué existe: quien aprueba un cambio de precios no lee código. Tiene que ver los precios de hoy y los nuevos, sacados
// de abrir las dos versiones, no escritos por quien programó.
//
// Lo que no se puede perder:
//   · la forma del archivo, que la lee otro programa, y los números de las dos versiones (T1);
//   · se guarda lo que se ve y nada escondido, y lo que no entra lo dice (T2);
//   · los datos inventados no tocan el código (T3);
//   · ante la duda de que haya alguien de verdad no hay ejemplo (T4, T5, T10);
//   · lo que tarda, falla o no se puede armar queda dicho con su motivo, y no frena (T6, T7, T8);
//   · un ejemplo de otra versión del código no se muestra (T9).
// Las que abren Chrome se saltean con constancia donde no está. Todo lo de los ejemplos es inventado.
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/live-example.test.js < /dev/null
require('./lib/own-tmp.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TOOL = path.join(__dirname, '..', 'lib', 'live-example.js');
const LE = require(TOOL);
const NO_CHROME = !require('../../../../scripts/lib/machine-chrome.js').find() && 'en esta máquina no hay un Google Chrome que se pueda usar';
const REAL = { skip: NO_CHROME, timeout: 240000 };

const DATES = { GIT_AUTHOR_DATE: '2026-01-02T03:04:05Z', GIT_COMMITTER_DATE: '2026-01-02T03:04:05Z' };
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...DATES } });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function put(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
}
/** Un proyecto con su remoto: `before` en la rama principal y `after` en la de trabajo. */
function project({ before, after = {}, trunk = 'main' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proyecto-'));
  const repo = path.join(dir, 'codigo');
  git(dir, 'init', '-q', '--bare', '-b', trunk, 'remoto.git');
  git(dir, 'init', '-q', '-b', trunk, 'codigo');
  put(repo, before);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'antes');
  git(repo, 'remote', 'add', 'origin', path.join(dir, 'remoto.git'));
  git(repo, 'push', '-q', 'origin', trunk);
  git(repo, 'remote', 'set-head', 'origin', trunk);
  git(repo, 'checkout', '-q', '-b', 'trabajo');
  put(repo, after);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'ahora');
  return repo;
}
const STORIES = fs.mkdtempSync(path.join(os.tmpdir(), 'historias-'));
put(STORIES, { 'specs/1-4-precios.md': '---\nstory: 1.4\ntitle: Precios\nstatus: in-progress\n---\n# Precios\n' });
git(STORIES, 'init', '-q');
const STORY = path.join(STORIES, 'specs', '1-4-precios.md');

function run(cmd, repo, args = [], env = {}) {
  const r = spawnSync(process.execPath, [TOOL, cmd, '--story', STORY, '--repo', repo, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  const file = path.join(repo, '.advisors', 'dod-runtime', '1.4-live-example.json');
  return { code: r.status, out: `${r.stdout}${r.stderr}`, data: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null };
}
const page = (body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>La Espiga</title>${head}</head><body>${body}</body></html>`;
const prices = (list) => page(`<h1>La Espiga</h1><h2>Precios</h2><ul>${list.map(([what, price]) => `<li><strong>${what}</strong> <span>$ ${price}</span></li>`).join('')}</ul>`);
const OLD = [['Medialuna', 700], ['Factura', 650], ['Pan', 1200], ['Torta', 9000]];
const NEW = [['Medialuna', 800], ['Factura', 750], ['Pan', 1400], ['Torta', 9900]];

// 🔴 Falla con: una rama principal que no se llama main, un árbol que no es el del último commit, o un precio de menos
test('T1 LiveExample_Prices_ContractAndTable — los ocho precios, con la forma que lee el otro programa', REAL, () => {
  const repo = project({ before: { 'index.html': prices(OLD) }, after: { 'index.html': prices(NEW) }, trunk: 'principal' });
  const r = run('make', repo, ['--page', 'index.html']);
  assert.strictEqual(r.code, 0, r.out);
  const { at, ...data } = r.data;
  assert.match(at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const side = (list) => ({ exists: true, cut: false, blocks: [{ heading: '', texts: ['La Espiga'] }, ...list.map(([what, price]) => ({ heading: 'Precios', texts: [what, `$ ${price}`] }))] });
  assert.deepStrictEqual(data, {
    version: 1, story: '1.4', change: { base: git(repo, 'rev-parse', 'origin/principal'), tree: git(repo, 'rev-parse', 'HEAD^{tree}') },
    status: 'made', reason: null,
    examples: [{ kind: 'page', page: 'index.html', as: 'stranger', invented: [], before: side(OLD), after: side(NEW) }],
  });
  const shown = run('show', repo);
  assert.strictEqual(shown.code, 0, shown.out);
  assert.deepStrictEqual(shown.out.trim().split('\n'), ['| Página | Antes | Ahora |', '|---|---|---|',
    ...OLD.map(([what, price], i) => `| index.html | ${what} · &#36; ${price} | ${what} · &#36; ${NEW[i][1]} |`)]);
});

test('T2 LiveExample_OnlyWhatIsSeen — nada escondido, cada renglón junto, y lo que no entra lo dice', REAL, () => {
  const many = Array.from({ length: 201 }, (_, i) => `<p>renglón ${i}</p>`).join('');
  const repo = project({
    before: { 'index.html': page('<p>hola</p>') },
    after: {
      'tienda/estilo.css': '.no{display:none}.lejos{position:absolute;left:-9999px}.chico{position:absolute;width:1px;height:1px;overflow:hidden}.fila{display:flex}.clara{opacity:0}',
      'tienda/index.html': page(`<h1>La <em>Espiga</em></h1><h2>Sin nada abajo</h2><h2>Precios</h2>
        <p class="no">oculto</p><p class="lejos">afuera</p><p class="chico">para lectores</p><div class="clara"><p>transparente</p></div><script>1</script>
        <table><tr><td>Pan</td><td>$ 900</td></tr></table>
        <div class="fila"><div>Torta</div><div>$ 5000</div></div>
        <ul style="display:flex;flex-direction:column"><li>uno</li><li>dos</li></ul>
        <p>Pedí <b>hoy</b></p><input value="escrito"><input type="password" value="clave"><select><option>chico</option><option selected>grande</option></select>
        <script>alert('un cartel no cuelga la página'); setTimeout(() => { document.body.insertAdjacentHTML('beforeend', '<p>llega después</p>'); }, 200);</script>`, '<link rel="stylesheet" href="/estilo.css">'),
      'larga.html': page(many),
      'justa.html': '<p>Señor, 200 letras y sin decir en qué alfabeto</p><p>' + 'a'.repeat(200) + '</p>',
      'ancha.html': page(`<p>${'a'.repeat(201)}</p>`),
    },
  });
  const r = run('make', repo, ['--page', 'tienda/index.html,larga.html,justa.html,ancha.html']);
  assert.strictEqual(r.data.status, 'made', r.out);
  const [shop, long, exact, wide] = r.data.examples;
  assert.deepStrictEqual(shop.before, { exists: false, cut: false, blocks: [] });
  assert.deepStrictEqual(shop.after.blocks.map((b) => [b.heading, ...b.texts]), [['', 'La', 'Espiga'], ['La Espiga', 'Sin nada abajo'],
    ['Precios', 'Pan', '$ 900'], ['Precios', 'Torta', '$ 5000'], ['Precios', 'uno'], ['Precios', 'dos'], ['Precios', 'Pedí', 'hoy'], ['Precios', 'escrito', 'grande'], ['Precios', 'llega después']]);
  assert.strictEqual(shop.after.cut, false);
  assert.strictEqual(long.after.cut, true, 'más de 200 bloques');
  assert.strictEqual(long.after.blocks.length, 200);
  assert.deepStrictEqual([exact.after.cut, exact.after.blocks.map((b) => b.texts[0])], [false, ['Señor, 200 letras y sin decir en qué alfabeto', 'a'.repeat(200)]]);
  assert.deepStrictEqual([wide.after.cut, wide.after.blocks[0].texts], [true, ['a'.repeat(200)]], 'más de 200 letras');
});

const TABLE = page('<nav><a href="/">Inicio</a> <a href="/encargos.html">Encargos</a></nav><h1>Panadería San José</h1><table><tr><th>Cliente</th><th>Pedido</th></tr><tbody id="l"></tbody></table><script>fetch("/encargos.json").then((r) => r.json()).then((d) => { document.getElementById("l").innerHTML = d.map((o) => `<tr><td>${o.cliente}</td><td>${o.pedido}</td></tr>`).join(""); });</script>');
const ORDERS = page('<h1>La Espiga</h1><h2>Encargos para el sábado</h2><ul id="l"></ul><script>fetch("encargos.json").then((r) => r.json()).then((d) => { document.getElementById("l").innerHTML = d.map((o) => `<li><b>${o.cliente}</b> <i>${o.telefono}</i> <span>${o.pedido}</span></li>`).join(""); });</script>');
const sample = (orders) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inventado-')), 'encargos.json');
  fs.writeFileSync(file, JSON.stringify(orders));
  return ['--sample', `encargos.json=${file}`];
};

test('T3 LiveExample_InventedPeople — los encargos con personas de la lista, sin tocar el código', REAL, () => {
  const repo = project({ before: { 'index.html': page('<h1>La Espiga</h1><p>Panadería San José</p>') }, after: { 'encargos.html': ORDERS, 'tabla.html': TABLE } });
  const r = run('make', repo, ['--page', 'encargos.html,tabla.html', ...sample([
    { cliente: 'Ana', telefono: '11 5555-0101', pedido: 'una docena de facturas', para: '2026-12-31T10:00:00Z' },
    { cliente: 'Luis', telefono: '11 5555-0102', pedido: 'dos panes' }])]);
  assert.strictEqual(r.data.status, 'made', r.out);
  const [one, two] = r.data.examples;
  assert.deepStrictEqual(two.after.blocks.map((b) => b.texts), [['Inicio', 'Encargos'], ['Panadería San José'], ['Cliente', 'Pedido'], ['Ana', 'una docena de facturas'], ['Luis', 'dos panes']],
    'los títulos de las columnas, el menú y el nombre del negocio no son personas');
  assert.deepStrictEqual(one.invented, [{ name: 'Ana', phone: '11 5555-0101' }, { name: 'Luis', phone: '11 5555-0102' }]);
  assert.deepStrictEqual(one.after.blocks.slice(1), [
    { heading: 'Encargos para el sábado', texts: ['Ana', '11 5555-0101', 'una docena de facturas'] },
    { heading: 'Encargos para el sábado', texts: ['Luis', '11 5555-0102', 'dos panes'] }]);
  assert.ok(!fs.existsSync(path.join(repo, 'encargos.json')), 'el dato inventado no se escribe en el código');
  // sin el dato, la página se vería vacía: es un ejemplo que engaña
  const without = run('make', repo, ['--page', 'encargos.html']);
  assert.deepStrictEqual([without.code, without.data.status, without.data.reason, without.data.examples], [0, 'not-made', 'failed', []]);
  assert.match(without.out, /encargos\.json.*--sample/);
});

test('T4 LiveExample_StrangerInTheSample_RealData — en los datos inventados, quien no es de la lista frena el ejemplo', () => {
  const repo = project({ before: { 'encargos.html': ORDERS } });
  const people = [{ cliente: 'Rosa' }, { cliente: 'rosa' }, { nombre: 'rosa', telefono: '11 5555-0101' }, { pedido: 'para Rosa' }, { cliente: 'Ana', telefono: '11 4321-9876' }, { nota: 'escribile a alguien@example.com' },
    { cliente: 'Luis Fernández' }, { titular: 'rosa' }, { Rosa: 'dos panes' }, { nota: '2026-05-01T Rosa' }, { nota: 'dni 12.345.678' }, { clientes: ['rosa'] }];
  for (const order of people) {
    const r = run('make', repo, ['--page', 'encargos.html', ...sample([order])]);
    assert.deepStrictEqual([r.code, r.data.reason, r.data.examples], [0, 'real-data', []], JSON.stringify(order));
  }
});

// 🔴 Falla con: un apellido real pegado a un nombre inventado, un nombre en el título o en un botón, o un documento
test('T10 LiveExample_Doubt — qué se toma por alguien de verdad, y qué no', () => {
  const side = (...texts) => ({ exists: true, cut: false, blocks: texts.length ? [{ heading: '', texts }] : [] });
  const doubt = (texts, known, apart) => LE.doubt({ before: side(), after: side(...texts) }, known, apart);
  for (const texts of [['Carlos Pérez'], ['Carlos', 'Pérez'], ['Pérez, Juan'], ['PÉREZ JUAN'], ['Luis Fernández'], ['Ana Luis Fernández'], ['Panadería San José'],
    ['llamá al 11 4321-9876'], ['2024-01-15 1155551234'], ['a@example.com'], ['DNI 12.345.678'],
    ['tel 011 12-34-5678'], ['Juan Del Valle'], ['Carlos De Los Santos']]) assert.strictEqual(doubt(texts), true, texts.join(' | '));
  for (const texts of [['Medialuna', '$ 800'], ['Ana', '11 5555-0101', 'una docena de facturas'], ['Ana', 'Luis'], ['Nuestros Precios'], ['La Espiga'], ['PRECIOS DE HOY'], ['LISTA DE PRECIOS'],
    ['30-12-2026 15:30'], ['desde el 2026-12-30 10 20'], ['$ 1.250.000']]) assert.strictEqual(doubt(texts), false, texts.join(' | '));
  assert.strictEqual(doubt(['Panadería San José'], ['Panadería San José']), false, 'el nombre del negocio, si ya se veía');
  assert.strictEqual(doubt(['Cliente', 'Pedido'], [], ['Cliente', 'Pedido']), false, 'dos columnas no son un nombre');
  assert.strictEqual(doubt(['Juan Pérez'], [], ['Juan Pérez', 'J']), true, 'una columna o un botón con un nombre, sí');
  // en los datos: un nombre adentro de una lista o de otro campo, y lo que no es un nombre
  for (const [data, who] of [[{ clientes: ['juan', 'Ana'] }, ['juan']], [{ cliente: { alias: 'juan' } }, ['juan']], [{ client: { name: 'juan' } }, ['juan']], [{ clients: [{ id: 1, label: 'juan' }] }, ['juan']],
    [{ clientes: [{ nota: 'para Rosa' }] }, ['para Rosa']], [{ nombre: 'juan', telefono: '1' }, ['juan']], [[{ nombre: 'medialuna', precio: 700 }], []],
    [{ clientes: [{ nombre: 'Ana', telefono: '11 5555-0101', pedido: 'una docena', para: '2026-12-31T10:00:00Z' }] }, []], [{ cliente: '' }, []]]) assert.deepStrictEqual(LE.peopleIn(JSON.stringify(data)), who, JSON.stringify(data));
  const same = side('Carlos Pérez');
  assert.strictEqual(LE.doubt({ before: same, after: same }), false, 'lo que está igual ya se ve hoy');
});

// 🔴 Falla con: un nombre de verdad que ya está en el proyecto y el cambio muestra
test('T5 LiveExample_StrangerInTheProject_RealData — ante la duda en lo que cambió, no hay ejemplo', REAL, () => {
  const line = (text) => page(`<h1>Panadería San José</h1><p>Llamanos al 011 4444-5555</p><p>Carlos Pérez</p><p>${text}</p>`);
  const cases = {
    'un cliente en los datos que lee la página': [{ 'index.html': page('<p>hola</p>'), 'encargos.json': '[{"cliente":"yamila","telefono":"1","pedido":"pan"}]' }, { 'index.html': ORDERS }],
    'un nombre y un apellido': [{ 'index.html': line('Debe $ 700') }, { 'index.html': line('Marcos Díaz debe $ 800') }],
    'un nombre en el título': [{ 'index.html': page('<h1>La Espiga</h1><p>hola</p>') }, { 'index.html': page('<h1>Reserva de Marcos Díaz</h1><p>hola</p>') }],
  };
  for (const [what, [before, after]] of Object.entries(cases)) {
    const r = run('make', project({ before, after }), ['--page', 'index.html']);
    assert.deepStrictEqual([r.code, r.data.status, r.data.reason, r.data.examples], [0, 'not-made', 'real-data', []], `${what}: ${r.out}`);
  }
  // lo que ya estaba igual en las dos versiones, y el nombre del negocio, no son duda
  const same = run('make', project({ before: { 'index.html': line('Pan $ 700') }, after: { 'index.html': line('Pan $ 800') } }), ['--page', 'index.html']);
  assert.strictEqual(same.data.status, 'made', same.out);
});

test('T6 LiveExample_NeverEnds_Timeout — una página que no termina se corta, lo dice y no frena', REAL, () => {
  const repo = project({ before: { 'index.html': page('<p>hola</p>') }, after: { 'index.html': page('<p>hola</p><script>while (true) {}</script>') } });
  const r = run('make', repo, ['--page', 'index.html'], { TYCON_COMPARE_TIMEOUT_MS: '6000' });
  assert.deepStrictEqual([r.code, r.data.status, r.data.reason, r.data.examples], [0, 'not-made', 'timeout', []], r.out);
});

test('T7 LiveExample_CannotOpen_SaysWhy — sin página, sin navegador o sin rama principal: el motivo, y sigue', async () => {
  const repo = project({ before: { 'index.html': page('<p>hola</p>'), 'app.js': '1' } });
  for (const what of ['nada.html', 'app.js', '']) {
    const r = run('make', repo, ['--page', what]);
    assert.deepStrictEqual([r.code, r.data.reason], [0, 'not-a-page'], `«${what}»: ${r.out}`);
  }
  const tree = git(repo, 'rev-parse', 'HEAD^{tree}');
  await assert.rejects(LE.example({ repo, base: tree, tree, pages: ['index.html'], chrome: null }), { reason: 'no-browser' });
  git(repo, 'remote', 'remove', 'origin');
  const lost = run('make', repo, ['--page', 'index.html']);
  assert.deepStrictEqual([lost.code, lost.data.reason, lost.data.change.base], [0, 'failed', null], lost.out);
  assert.match(run('show', repo).out, /No se pudo armar un ejemplo de antes y ahora \(failed\)/);
  // lo único que sale mal: no tener dónde escribirlo
  assert.strictEqual(run('make', path.join(repo, 'app.js'), ['--page', 'index.html']).code, 2);
});

test('T8 LiveExample_NeedsBuild_Failed — una pantalla que hay que compilar no pasa por una página vacía', REAL, () => {
  const app = page('<div id="root"></div><script type="module" src="/src/main.tsx"></script>');
  const repo = project({ before: { 'index.html': app, 'src/main.tsx': 'x' }, after: { 'src/main.tsx': 'y' } });
  const r = run('make', repo, ['--page', 'index.html']);
  assert.deepStrictEqual([r.code, r.data.reason], [0, 'failed'], r.out);
  assert.match(r.out, /compilarla/);
  // lo que falta de afuera: un dato, siempre; un programa, sólo si sin él la página da error
  const outside = (script) => project({ before: { 'index.html': page('<p>hola</p>') }, after: { 'index.html': page(`<p>hola</p>${script}`) } });
  for (const script of ['<script>fetch("https://api.example.com/precios").catch(() => {});</script>', '<script src="https://cdn.example.com/marco.js"></script><script>Marco.dibujar();</script>']) {
    const lost = run('make', outside(script), ['--page', 'index.html']);
    assert.deepStrictEqual([lost.code, lost.data.reason], [0, 'failed'], lost.out);
    assert.match(lost.out, /example\.com, y no está en el código/);
  }
  const counter = run('make', outside('<script src="https://visitas.example.com/contador.js"></script>'), ['--page', 'index.html']);
  assert.strictEqual(counter.data.status, 'made', counter.out);
});

test('T9 LiveExample_OtherVersion_NotShown — vale para el código que se abrió, guardado o no; si cambia, lo dice', REAL, () => {
  const repo = project({ before: { 'index.html': prices(OLD) } });
  put(repo, { 'index.html': prices(NEW) });
  const r = run('make', repo, ['--page', 'index.html']);
  assert.strictEqual(r.data.status, 'made', r.out);
  git(repo, 'add', 'index.html');
  git(repo, 'commit', '-qm', 'ahora');
  assert.strictEqual(r.data.change.tree, git(repo, 'rev-parse', 'HEAD^{tree}'), 'guardar lo mismo no cambia el árbol');
  assert.match(run('show', repo).out, /Medialuna · &#36; 700 \| Medialuna · &#36; 800/);
  put(repo, { 'index.html': prices(OLD) });
  assert.match(run('show', repo).out, /es de otra versión del código/);
});
