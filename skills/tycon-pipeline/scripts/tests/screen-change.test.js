#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * screen-change.test.js — la maqueta no se pide si en la pantalla sólo cambian textos, colores o estilos; ante la duda, sí.
 *
 * Los casos de fixtures/screen-change/cases.json son de una librería que no existe. Su respuesta la escribió un revisor
 * antes de correr el comparador, sin haberlo leído. Después, el comparador sobre un repo de juguete, y una historia
 * desde «Aprobar el plan» hasta «Preparar el pull request». El camino corto se prueba en adhoc-screen.test.js.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/screen-change.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

process.env.TYCON_PACKS_DEFAULT = 'all';
const SCRIPTS = path.join(__dirname, '..');
const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
const { changeOf, screenChange } = require(path.join(SCRIPTS, 'lib', 'screen-change.js'));
const { mockupStep8, textAndStyleInPlan, screenStory } = require(path.join(SCRIPTS, 'mockup.js'));
const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'screen-change', 'cases.json'), 'utf8'));

const BASE = { tsx: CASES.base.tsx.join('\n'), css: CASES.base.css.join('\n') };
const tmp = (pre) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
const ENV = { ...casaDePrueba('screen-change').env, GIT_AUTHOR_DATE: '2026-10-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-01T10:00:00Z' };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'maintenance.auto=false', ...a], { encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const put = (dir, rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const tsx = (before, after, defined) => changeOf('src/pantallas/x.tsx', before, after, defined);
/** Una pantalla mínima con `body` adentro, para los casos sueltos. */
const screen = (body) => `export const X = ({ a, props }) => (\n  <main>\n    ${body}\n  </main>\n);\n`;
const asks = (from, to) => Boolean(tsx(screen(from), screen(to)).problem);

/** Un repo con la pantalla de los casos guardada en main, en una rama de trabajo. */
function repo(files = {}) {
  const d = tmp('pantalla-');
  git(d, 'init', '-q', '-b', 'main');
  for (const [rel, text] of Object.entries({ 'src/pantallas/Catalogo.tsx': BASE.tsx, 'src/pantallas/catalogo.css': BASE.css, ...files })) put(d, rel, text);
  git(d, 'add', '.');
  git(d, 'commit', '-qm', 'base');
  git(d, 'checkout', '-q', '-b', 'cambio');
  return d;
}

// ── los casos ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('T1 los casos están bien armados: cada reemplazo toca un solo lugar, y las respuestas nombran casos que existen', () => {
  const ids = CASES.cases.map((c) => c.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'sin ids repetidos');
  for (const c of CASES.cases) {
    if (c.from !== undefined) assert.strictEqual(BASE[c.file || 'tsx'].split(c.from).length, 2, `${c.id}: «${c.from}» tiene que estar una sola vez`);
  }
  for (const id of [...CASES.answers.skips, ...CASES.answers.unseen]) assert.ok(ids.includes(id), id);
});

// 🔴 Falla con: un cambio de la pantalla que deja de pedir la maqueta, o uno de texto o estilo que la sigue pidiendo.
for (const c of CASES.cases) {
  const skips = CASES.answers.skips.includes(c.id);
  test(`T2 ${c.id}: ${c.what} → ${skips ? 'no pide' : 'pide'}`, () => {
    const kind = c.file || 'tsx';
    const r = c.from === undefined ? changeOf(c.path, c.before, c.after)
      : changeOf(`src/pantallas/x.${kind}`, BASE[kind], BASE[kind].replace(c.from, () => c.to), (name) => ((c.project || '').includes(`.${name} `) ? 'estilos.css' : null));
    assert.strictEqual(Boolean(r.problem), !skips, JSON.stringify(r));
    if (r.problem) assert.ok(Number.isInteger(r.line) && r.line > 0, 'dice el renglón');
  });
}

test('T3 lo que no cambia no pide nada, y dice el renglón de lo que sí cambió', () => {
  assert.deepStrictEqual(tsx(BASE.tsx, BASE.tsx), { texts: 0, styles: 0 });
  const r = tsx(BASE.tsx, BASE.tsx.replace('<p>{aviso}</p>', '<p hidden>{aviso}</p>'));
  assert.strictEqual(r.line, 17);
  assert.deepStrictEqual(tsx(BASE.tsx, BASE.tsx.replace('Catálogo de la librería', 'Libros').replace('text-slate-900', 'text-slate-700')), { texts: 1, styles: 1 });
});

// ── leer sin equivocarse: lo que parece una etiqueta y no lo es, y lo que esconde código ────────────────────────────

test('T4 una comparación, un tipo y una expresión regular no se leen como etiquetas: su cambio pide la maqueta', () => {
  const code = 'const f = <T,>(x: T) => x;\nconst g = (a: number, b: number) => a < b && b > 3;\nconst r = /<p>uno<\\/p>/;\nconst n: Array<Map<string, number>> = [];\n';
  const src = code + screen('<p>Hola</p>');
  assert.deepStrictEqual(tsx(src, src.replace('Hola', 'Chau')), { texts: 1, styles: 0 }, 'lo lee entero');
  for (const [from, to] of [['b > 3', 'b > 4'], ['a < b', 'b < a'], ['uno', 'dos'], ['string, number', 'string, string']]) {
    assert.ok(tsx(src, src.replace(from, to)).problem, `${from} → ${to}`);
  }
});

test('T5 el código adentro de una plantilla de texto, de un atributo o de una lista se compara', () => {
  assert.ok(asks('<p title={`Hola ${a}`}>x1</p>', '<p title={`Chau ${a}`}>x1</p>'), 'la plantilla');
  assert.ok(asks('<p>{`${a ? `si ${a}` : 1}`}</p>', '<p>{`${a ? `si ${a}` : 2}`}</p>'), 'una plantilla adentro de otra');
  assert.ok(asks('<ul>{a.map((x) => <li key={x}>{x.uno}</li>)}</ul>', '<ul>{a.map((x) => <li key={x}>{x.dos}</li>)}</ul>'), 'una lista');
  assert.ok(asks('<p>{a /* nota */}</p>', '<p>{!a /* nota */}</p>'), 'al lado de un comentario');
});

test('T6 un salto de renglón después de «return» cambia lo que hace el código: pide', () => {
  const src = 'const X = () => {\n  return <p>Hola</p>;\n};\n';
  assert.ok(tsx(src, src.replace('return <p>', 'return\n    <p>')).problem);
});

test('T7 un archivo que no se lee entero pide, y no se cae', () => {
  for (const roto of ['<p>uno', '<p>uno</b>', '<p>{a</p>', "<p title='uno>x1</p>", '<p>a > b</p>', '<p>{`sin cerrar}</p>']) {
    const r = tsx(screen('<p>uno</p>'), screen(roto));
    assert.match(r.problem, /no lo pude leer entero/, roto);
  }
  const hondo = `${'<div>'.repeat(20000)}${'</div>'.repeat(20000)}`;
  assert.ok(tsx(screen('<p>uno</p>'), screen(hondo)).problem, 'uno larguísimo tampoco se cae');
  assert.ok(changeOf('a.css', '.a { color: #fff; }', '.a { color: #fff; }}').problem, 'una hoja con una llave de más');
});

// 🔴 Falla con: una expresión que prueba todas las combinaciones y tarda minutos, o no contesta nunca.
test('T31 un texto largo, armado a propósito o no, se contesta enseguida', () => {
  // cada uno con 400 mil letras: con una expresión que crece al cuadrado serían minutos, y así, menos de un segundo entre todos
  // lo de antes, lo que se repite, cuántas veces y lo de después
  const largos = [
    ['.tsx', 'const r = <p style={{', 'a:11,', 8e4], ['.tsx', 'const r = <p style={{a:1', ' ', 4e5], ['.tsx', 'const r = <p style={{a:', '1', 4e5], ['.tsx', 'const r = <p style={{', 'a', 4e5], ['.tsx', 'const r = ', '/[', 2e5], ['.tsx', 'const r = /', '[]', 2e5],
    ['.tsx', '', '/* ', 13e4], ['.tsx', 'const r = <p>{', '/**/', 1e5, 'a</p>'], ['.tsx', 'const r = <p>', '{/* ', 1e5], ['.tsx', 'const r = "', '\\"', 2e5], ['.tsx', '', '`${', 13e4], ['.tsx', '', '(', 4e5], ['.tsx', 'const r = ', '<', 4e5],
    ['.tsx', 'const r = <p>', ' ', 4e5, 'a</b>'], ['.tsx', 'const r = <p>', '&a', 2e5, '</p>'], ['.tsx', 'const r = <p></', ' ', 4e5, 'x'], ['.tsx', 'const r = <p a={', ' ', 4e5, 'x'], ['.css', '', '/* ', 13e4], ['.css', '', 'url(', 1e5], ['.css', '', '\\', 4e5], ['.css', '"', '\\"', 2e5], ['.css', '', '{', 4e5], ['.css', 'a', ' ', 4e5, 'b'], ['.css', '.a{margin:', '1', 4e5, '}'],
  ];
  const plan = put(tmp('largo-'), 'plan.md', `screen-change: text-and-style — a${' '.repeat(4e5)}b`);
  const program = `const { changeOf } = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'screen-change.js'))});
    for (const [ext, antes, pieza, veces, despues = ''] of ${JSON.stringify(largos)}) { const s = antes + pieza.repeat(veces) + despues; changeOf('a' + ext, 'x', s); changeOf('a' + ext, s, s); console.log(ext + ' ' + antes + pieza); }
    const lista = (clase) => 'const r = <p className="' + Array.from({ length: 2e5 }, (_, i) => clase + i).join(' ') + '">x</p>;';
    changeOf('a.tsx', lista('a'), lista('b')); console.log('doscientas mil clases, todas distintas');
    const hondo = (t) => 'const r = ' + '<div>'.repeat(2000) + ('<p>' + t + '</p>').repeat(4e4) + '</div>'.repeat(2000) + ';';
    changeOf('a.tsx', hondo('uno'), hondo('dos')); console.log('cuarenta mil textos adentro de dos mil etiquetas');
    require(${JSON.stringify(path.join(SCRIPTS, 'mockup.js'))}).textAndStyleInPlan(${JSON.stringify(plan)}, ${JSON.stringify(plan)}); console.log('plan');`;
  const r = spawnSync(process.execPath, ['-e', program], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  const contestados = r.stdout.trim().split('\n');
  assert.strictEqual(contestados.length, largos.length + 3, `después de «${contestados.pop()}» no contestó: ${r.stderr.slice(0, 300)}`);
});

// ── qué es un botón, sin mirar palabras ─────────────────────────────────────────────────────────────────────────────

test('T8 el texto de algo que se toca no cambia de palabras, esté como esté armado', () => {
  for (const con of [
    (t) => `<button type="submit"><span><b>${t}</b></span></button>`,
    (t) => `<a href="/x">${t}</a>`,
    (t) => `<div onClick={a}><p>${t}</p></div>`,
    ...['onKeyDown', 'onPointerDown', 'onTouchStart', 'onMouseDown', 'onDoubleClick', 'onPress', 'onSelect'].map((on) => (t) => `<div ${on}={a}><p>${t}</p></div>`),
    (t) => `<p to="/x">${t}</p>`,
    (t) => `<p {...props}>${t}</p>`,
    (t) => `<li role="button">${t}</li>`,
    (t) => `<Tarjeta><span>${t}</span></Tarjeta>`,
    (t) => `<Tarjeta><div><b>${t}</b></div></Tarjeta>`,
    (t) => `<Enviar type="submit"><p>${t}</p></Enviar>`,
    (t) => `<Menu.Opcion>${t}</Menu.Opcion>`,
    (t) => `<Boton><p>${t}</p></Boton>`,
    (t) => `<Boton><div><p><b>${t}</b></p></div>{/* nota */}</Boton>`,
    (t) => `<Boton>{a ? <p>${t}</p> : <p>Otra</p>}</Boton>`,
    (t) => `<Boton><span className="dibujo" /><p>${t}</p></Boton>`,
    (t) => `<Menu><li>${t}</li><li>Otra</li></Menu>`,
    (t) => `<Tarjeta pie={<span>${t}</span>}>{a}</Tarjeta>`,
    (t) => `<button aria-label="${t}">{a}</button>`,
    (t) => `<Boton title="${t}" />`,
  ]) {
    assert.ok(asks(con('Uno'), con('Otro')), con('Uno'));
    assert.ok(!asks(con('Uno'), con('¡UNÓ!')), `mayúsculas, acentos y signos sí: ${con('Uno')}`);
    assert.ok(asks(con('Uno 1'), con('UNO 1')), `con un número no se perdona nada: ${con('Uno')}`);
  }
});

// 🔴 Falla con: otra palabra en algo que se puede tocar, adentro de lo que sea, que pasa como un texto cualquiera.
test('T28 otra palabra adentro de un componente, una lista, la etiqueta de un campo o algo que no conoce pide', () => {
  for (const con of [
    (t) => `<Menu><ul><li>${t}</li><li>Editar</li></ul></Menu>`,
    (t) => `<ul><li><p>${t}</p></li></ul>`,
    (t) => `<li>${t}</li>`,
    (t) => `<Opcion><li><p>${t}</p></li></Opcion>`,
    (t) => `<Tarjeta><section><h3>${t}</h3></section></Tarjeta>`,
    (t) => `<Tema.Provider value={a}><section><p>${t}</p></section></Tema.Provider>`,
    (t) => `<Boton><Dibujo /><p>${t}</p></Boton>`,
    (t) => `<label><input type="checkbox" /> ${t}</label>`,
    (t) => `<label><p>${t}</p></label>`,
    (t) => `<ion-item><p>${t}</p></ion-item>`,
    (t) => `<section data-bs-toggle="tab"><p>${t}</p></section>`,
    (t) => `<div tabIndex={0} onFocus={a}><p>${t}</p></div>`,
    (t) => `<div onChange={a}><p>${t}</p></div>`,
    (t) => `<section hidden><p>${t}</p></section>`,
    (t) => `<p ref={a}>${t}</p>`,
    ...['button', 'a', 'summary'].map((tag) => (t) => `<${tag}><h3>${t}</h3></${tag}>`),
    (t) => `<p><span onClick={a}>${t}</span></p>`,
    (t) => `<nav><div>${t}</div></nav>`,
    (t) => `<div>${t}</div>`,
  ]) {
    assert.ok(asks(con('Uno'), con('Otro')), con('Uno'));
    assert.ok(!asks(con('Uno'), con('¿UNÓ?')), `mayúsculas, acentos y puntuación sí: ${con('Uno')}`);
  }
});

test('T22 otra palabra en un título, un párrafo o una celda sueltos no pide', () => {
  for (const con of [(t) => `<section id="x"><div className="p-4"><p>${t}</p></div></section>`, (t) => `<article><header><h1 className="a" data-testid="t"><b>${t}</b></h1></header></article>`,
    (t) => `<form onSubmit={a} noValidate><h2>${t}</h2><Campo /></form>`, (t) => `<fieldset><legend>${t}</legend></fieldset>`, (t) => `<table><caption>x1</caption><thead><tr><th scope="col">${t}</th></tr></thead></table>`,
    (t) => `<table><tbody>{a.map((x) => <tr key={x}><td colSpan="2">${t}</td></tr>)}</tbody></table>`, (t) => `<dl><dt>${t}</dt><dd>x1</dd></dl>`, (t) => `<figure><figcaption>${t}</figcaption></figure>`, (t) => `<><p>${t}</p></>`]) {
    assert.ok(!asks(con('Uno'), con('Otro')), con('Uno'));
  }
});

// 🔴 Falla con: un botón que dice «✓» y pasa a decir «✗» como si fuera un signo de puntuación.
test('T29 en algo que se toca se perdona la puntuación; una flecha, una marca o un dibujo es otra cosa', () => {
  const boton = (t) => `<button>${t}</button>`;
  for (const [de, a] of [['Guardar', 'Guardar…'], ['Guardar', '¿Guardar?'], ['Si, guardar', 'Sí: «guardar».'], ['GUARDAR  TODO', 'Guardar todo'], ['Guardar', '(Guardar)'], ['保存', '「保存」。'], ['保存！', '保存？']]) assert.ok(!asks(boton(de), boton(a)), `${de} → ${a}`);
  for (const [de, a] of [['← Seguir', 'Seguir →'], ['✓ Aceptar', '✗ Aceptar'], ['+ Agregar', '- Agregar'], ['👍 Enviar', '👎 Enviar'], ['Guardar', 'Guardar ★'], ['A / B', 'A & B']]) assert.ok(asks(boton(de), boton(a)), `${de} → ${a}`);
});

test('T30 lo que se lee de un campo o de una imagen cambia de palabras; lo que nombra una casilla o un botón, no', () => {
  for (const con of [(t) => `<input placeholder="${t}" value={a} onChange={a} />`, (t) => `<input type="email" required placeholder="${t}" />`, (t) => `<textarea rows="3" placeholder="${t}" />`, (t) => `<img src="/x.png" alt="${t}" />`,
    (t) => `<section aria-label="${t}">{a}</section>`, (t) => `<select name="x" aria-label="${t}">{a}</select>`]) assert.ok(!asks(con('Uno'), con('Otro')), con('Uno'));
  for (const con of [...'checkbox radio button submit reset image file range color hidden'.split(' ').map((type) => (t) => `<input type="${type}" title="${t}" />`), (t) => `<input type={a} title="${t}" />`, (t) => `<img alt="${t}" onClick={a} />`,
    (t) => `<label><input placeholder="${t}" /></label>`, (t) => `<button><img src="/x.png" alt="${t}" /></button>`, (t) => `<Campo><input placeholder="${t}" /></Campo>`, (t) => `<input {...a} placeholder="${t}" />`]) assert.ok(asks(con('Uno'), con('Otro')), con('Uno'));
});

test('T9 una regla que no sabe de idiomas: el mismo resultado en cualquier alfabeto', () => {
  for (const [uno, otro] of [['Нет', 'Да'], ['いいえ', 'はい'], ['Nein', 'Ja'], ['لا', 'نعم'], ['नहीं', 'हाँ'], ['か', 'が'], ['は', 'ぱ']]) {
    assert.ok(asks(`<button>${uno}</button>`, `<button>${otro}</button>`), `${uno} → ${otro}`);
    assert.ok(!asks(`<p>${uno}</p>`, `<p>${otro}</p>`), `en un renglón común: ${uno} → ${otro}`);
  }
});

test('T10 el texto de una etiqueta que es un dato, o que no conoce, no se perdona', () => {
  for (const tag of ['option', 'textarea', 'title', 'style', 'mi-boton']) assert.ok(asks(`<${tag}>uno</${tag}>`, `<${tag}>UNO</${tag}>`), tag);
});

// ── los estilos que tapan a otros ───────────────────────────────────────────────────────────────────────────────────

test('T11 un estilo que puede quedar tapado por otro, o que tapa a otro, pide', () => {
  const css = (a, b) => Boolean(changeOf('a.css', a, b).problem);
  assert.ok(css('.a { font: 0/0 a; font-size: 16px; }', '.a { font: 0/0 a; }'), 'sacar el tamaño deja la letra en cero');
  assert.ok(css('.a { all: unset; color: #333; }', '.a { all: unset; color: #444; }'), 'al lado de «all» no se sabe qué queda');
  assert.ok(css('.a { color: #333; }', '.a { color: transparent !important; color: #333; }'));
  assert.ok(css('.a { color: #333; }', '.a { color: var(--nada); }'), 'una variable no se sabe qué vale');
  assert.ok(css('.a { margin: 8px; }', '.a { margin: 900px; }'), 'un espacio enorme');
  assert.ok(css('.a { font-size: 16px; }', '.a { font-size: 1px; }'), 'una letra que no se lee');
  assert.ok(css('.a::before { content: "/*"; } .b { color: #fff; } .c::after { content: "*/"; }', '.a::before { content: "/*"; } .b { display: none; } .c::after { content: "*/"; }'), 'un texto que parece un comentario no tapa lo que hay en el medio');
  assert.ok(!css('.a { font-size: 16px; border: 1px solid #ccc; }', '.a { font-size: 1.25rem; border: 2px dashed #ddd; }'));
  assert.ok(asks("<p style={{ font: a, color: '#333' }}>x1</p>", "<p style={{ font: a, color: '#444' }}>x1</p>"), 'con código en el estilo, todo el estilo se compara');
});

// 🔴 Falla con: algo que parece el principio de un comentario, no lo es, y tapa una regla que esconde o muestra.
test('T33 en una hoja de estilos, sólo un comentario de verdad se saltea', () => {
  const pide = (antes, despues = '') => Boolean(changeOf('a.css', `${antes}\n.a { display: none; }\n${despues}`, `${antes}\n.a { display: block; }\n${despues}`).problem);
  for (const antes of ['@import url(/*.css);', '.b { background: url( /*/x.png ); }', '@import URL(//x/*.css);', '[title="a\\\n/* b"] { color: #fff; }', "[title='/*'] { color: #fff; }", '.w-1\\/* { color: #fff; }', '/* uno */', '/**/', '']) {
    assert.ok(pide(antes), antes);
    assert.ok(pide(antes, '/* un comentario después */'), `${antes}, con un comentario más abajo`);
  }
  // un texto que corta un salto raro, una dirección con un paréntesis o una comilla adentro, y lo que parece un estilo en un texto
  for (const antes of ['.b { x: "a\f "/*\n; }', '.b { x: "a\r "/*\n; }', '@import url(a\\)/*b);', '@import url(a"b) "/*";']) assert.ok(pide(antes, '/* c */'), JSON.stringify(antes));
  assert.ok(changeOf('a.css', '.a[title=";color:#fff;"] { display: none; }', '.a[title=";color:#000;"] { display: none; }').problem, 'un texto del selector no es un estilo');
  assert.ok(!changeOf('a.css', '.a::after { content: "}"; color: #fff; }', '.a::after { content: "}"; color: #000; }').problem, 'una llave adentro de un texto no rompe la hoja');
  assert.ok(changeOf('a.css', '.a::after { content: "}"; }', '.a::after { content: "{"; }').problem, 'y su cambio se ve');
  for (const abierto of ['/* sin cerrar', '/*/']) assert.match(changeOf('a.css', '.a { color: #fff; }', `.a { color: #fff; } ${abierto}`).problem, /no lo pude leer entero/, abierto);
  assert.ok(!changeOf('a.css', '.a { color: #fff; } /* uno */', '.a { color: #fff; } /* otro } */').problem, 'un comentario que cambia no pide');
});

// ── contra un repo ──────────────────────────────────────────────────────────────────────────────────────────────────

test('T12 los archivos del disco contra su commit: nombra el archivo, el renglón y qué cambió', () => {
  const d = repo();
  const base = git(d, 'rev-parse', 'HEAD');
  const ver = (rel) => screenChange([{ repo: d, rel, base }]);
  put(d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('Catálogo de la librería', 'Libros').replace(/\n/g, '\r\n'));
  assert.deepStrictEqual(ver('src/pantallas/Catalogo.tsx'), { problem: null, texts: 1, styles: 0 }, 'los renglones de Windows no cuentan');
  put(d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('text-slate-500', 'hidden'));
  assert.match(ver('src/pantallas/Catalogo.tsx').problem, /^src\/pantallas\/Catalogo\.tsx, renglón 16: la clase «/);
  put(d, 'src/pantallas/Nueva.tsx', screen('<p>Hola</p>'));
  assert.match(ver('src/pantallas/Nueva.tsx').problem, /es un archivo nuevo/);
  assert.match(screenChange([{ repo: d, rel: 'src/pantallas/catalogo.css', base: null }]).problem, /no pude leer el de antes/, 'sin saber contra qué comparar, pide');
});

// 🔴 Falla con: una clase de color que el proyecto usa para esconder.
test('T13 una clase conocida que define el proyecto pide, esté o no guardada su hoja de estilos', () => {
  for (const css of ['.text-red-500 { display: none; }', 'p.text-red-500{display:none}', '@media print { .text-red-500:hover { display: none } }']) {
    const d = repo();
    put(d, 'estilos/tapa.css', css);
    put(d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('text-slate-500', 'text-red-500'));
    const f = [{ repo: d, rel: 'src/pantallas/Catalogo.tsx', base: git(d, 'rev-parse', 'HEAD') }];
    assert.match(screenChange(f).problem, /la define el proyecto \(estilos\/tapa\.css\)/, css);
    put(d, 'estilos/tapa.css', '.text-red-500-suave { display: none; }');
    assert.strictEqual(screenChange(f).problem, null, 'otra clase con un nombre parecido no cuenta');
  }
  for (const [rel, css, clase] of [['a.sass', '.text-red-500\n  display: none\n', 'text-red-500'], ['a.pcss', '.p-2{display:none}', 'p-2'], ['a.styl', '.p-2\n  display none\n', 'p-2'], ['a.css', '.md\\:p-2 { display: none; }', 'md:p-2'], ['a.less', '.p-2\\.5{display:none}', 'p-2.5']]) {
    const d = repo();
    put(d, `estilos/${rel}`, css);
    put(d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('text-slate-500', clase));
    assert.match(screenChange([{ repo: d, rel: 'src/pantallas/Catalogo.tsx', base: git(d, 'rev-parse', 'HEAD') }]).problem || 'no la pide', /la define el proyecto/, `${clase} en ${rel}`);
  }
});

// 🔴 Falla con: un color que cambia en mil lugares y busca mil veces la misma clase en las hojas del proyecto.
test('T32 cada clase se busca una sola vez por archivo', () => {
  const buscadas = [];
  const muchos = (clase) => screen(`<p className="md:${clase} p-2">x</p>`.repeat(1000));
  assert.deepStrictEqual(tsx(muchos('text-red-500'), muchos('text-blue-500'), (name) => { buscadas.push(name); return null; }), { texts: 0, styles: 1000 });
  assert.deepStrictEqual(buscadas.sort(), ['md:text-blue-500', 'md:text-red-500', 'text-blue-500', 'text-red-500']);
});

// ── una historia: del renglón del plan a la comprobación ────────────────────────────────────────────────────────────

const LINE = 'screen-change: text-and-style — el título dice «Libros»';
function story(d, { creates = false } = {}) {
  return put(d, 'specs/stories/story-1-1-x.md', ['---', 'story: "1.1"', 'title: "El título del catálogo"', 'status: in-progress', 'signed_for_sprint: 3',
    ...(creates ? ['files_to_create:', '  - src/pantallas/Ficha.tsx'] : []), 'files_to_modify:', '  - src/pantallas/Catalogo.tsx', '---', '# S', '', '## Acceptance Criteria', '',
    '1. **Given** un cliente **When** abre el catálogo **Then** lee «Libros».', '', '### Tests', '',
    '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|', '| T1 | `Titulo_DiceLibros` | 1 | e2e | x | y |', ''].join('\n'));
}
/** Una corrida en «Aprobar el plan», con `plan` escrito. */
function run(plan, opts) {
  const { home, env } = casaDePrueba('screen-change');
  const d = repo();
  const s = story(d, opts);
  const marker = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), ...args], { encoding: 'utf8', cwd: home, windowsHide: true,
    env: conVentana({ ...env, CLAUDE_CODE_SESSION_ID: 'ses-textos', TYCON_LANE_LLM: '0' }) });
  const r = marker('set', JSON.stringify({ storyId: '1.1', storyPath: s, repoPath: d, stepsCompleted: [0, 1, 2], stepsPending: [3, 4, 5, 6, 7, 8] }));
  assert.strictEqual(r.status, 0, r.stderr);
  const file = path.join(home, '.claude', '.tycon-pipeline', 'active', 'ses-textos.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const runDir = require(path.join(SCRIPTS, 'pipeline.js')).resolveRunDir(d, '1.1', true, s, { marker: read() });
  const planFile = path.join(runDir, 'step-02-bmad-plan.md');
  fs.writeFileSync(planFile, `# Plan\n\n## Qué hace\n\nCambia el título.\n\n${plan}\n`);
  return { home, d, s, marker, read, file, planFile };
}

test('T14 con el renglón del plan, «Aprobar el plan» no pide la maqueta y lo deja anotado; sin él, la pide y dice cómo se declara', () => {
  const con = run(LINE);
  let r = con.marker('complete-step', '3', '--approved', 'dale');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /sin maqueta: el plan dice que en la pantalla sólo cambian textos, colores o estilos \(el título dice «Libros»\)/);
  const m = con.read();
  assert.strictEqual(m.mockupDecision.screen, true);
  assert.strictEqual(m.mockupDecision.textAndStyle, 'el título dice «Libros»');
  assert.strictEqual(m.mockupApproval, undefined, 'nadie aprobó una maqueta, y no se dice que sí');
  const conMaqueta = run(LINE);
  r = conMaqueta.marker('complete-step', '3', '--approved', 'dale', '--mockup-approved', 'dale');
  assert.strictEqual(r.status, 1, 'quien dice que aprobó una maqueta tiene que tenerla, aunque el plan traiga el renglón');
  assert.match(r.stderr, /falta su maqueta/);
  const sin = run('Sólo cambia un texto.');
  r = sin.marker('complete-step', '3', '--approved', 'dale');
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /falta su maqueta/);
  assert.match(r.stderr, /screen-change: text-and-style/);
  assert.strictEqual(sin.read().planApproval, undefined);
});

test('T15 una historia que crea una pantalla no puede decir que sólo cambian textos', () => {
  const x = run(LINE, { creates: true });
  const r = x.marker('complete-step', '3', '--approved', 'dale');
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /la story crea una pantalla/);
  assert.strictEqual(x.read().planApproval, undefined);
  const d = repo();
  const dice = (creates) => textAndStyleInPlan(put(d, 'plan.md', `${LINE}\n`), put(d, 'specs/story-1-3-x.md', `---\nstory: "1.3"\nfiles_to_create:\n${creates}files_to_modify:\n  - src/pantallas/Catalogo.tsx\n---\n`)).problem;
  assert.strictEqual(dice('  - src/pantallas/Catalogo.test.tsx\n'), null, 'crear la prueba de la pantalla no es crear una pantalla');
  assert.strictEqual(dice('  - e2e/catalogo.spec.tsx\n  - cypress/e2e/catalogo.cy.tsx\n'), null, 'tampoco su prueba de navegador');
  assert.match(dice('  - src/pantallas/Catalogo.test.tsx\n  - src/pantallas/Ficha.tsx\n'), /crea una pantalla/);
  assert.match(dice('\n  - src/pantallas/Ficha.tsx\n'), /crea una pantalla/, 'con un renglón en blanco en la lista');
  const alFinal = textAndStyleInPlan(put(d, 'plan.md', `${LINE}\n`), put(d, 'specs/story-1-4-x.md', 'files_to_create:\n  - src/pantallas/Ficha.tsx'));
  assert.match(alFinal.problem, /crea una pantalla/, 'y en el último renglón del archivo, sin salto');
});

test('T16 el renglón del plan se lee con guion, en una lista o entre comillas invertidas, y pide un motivo', () => {
  const d = repo();
  const s = story(d);
  const dice = (line) => { const r = textAndStyleInPlan(put(d, 'plan.md', `# Plan\r\n\r\n${line}\r\n`), s); return r && r.what; };
  for (const line of [LINE, `- ${LINE}`, `\`${LINE}\``, LINE.replace('—', '-')]) assert.strictEqual(dice(line), 'el título dice «Libros»', line);
  for (const line of ['screen-change: text-and-style', 'screen-change: text-and-style —', 'screen-change: all — todo', 'Sin screen-change: text-and-style — no']) assert.strictEqual(dice(line), null, line);
  assert.strictEqual(textAndStyleInPlan(path.join(d, 'no-esta.md'), s), null);
});

// 🔴 Falla con: un plan que dice «sólo textos» y una pantalla que cambió de verdad, que llega al pull request sin maqueta.
test('T17 «Preparar el pull request» lo comprueba: si es cierto pasa y lo dice; si no, frena sin salida de emergencia y pide la maqueta', () => {
  const x = run(LINE);
  assert.strictEqual(x.marker('complete-step', '3', '--approved', 'dale').status, 0);
  const m = { ...x.read(), stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8] };
  fs.writeFileSync(x.file, JSON.stringify(m));
  put(x.d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('Catálogo de la librería', 'Libros'));
  assert.deepStrictEqual([mockupStep8(m, x.s).block, mockupStep8(m, x.s).compare], [null, false]);
  assert.match(mockupStep8(m, x.s).note, /1 de texto, 0 de estilo/);
  assert.match(x.marker('complete-step', '8').stderr, /sin maqueta: en la pantalla sólo cambian textos/);
  put(x.d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('{esAdmin && ', '{'));
  const r = x.marker('complete-step', '8');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /y no es así\. En src\/pantallas\/Catalogo\.tsx, renglón 32: cambió algo que no es un texto ni un estilo/);
  assert.match(r.stderr, /approve-mockup --approved/);
  assert.match(r.stderr, /no se abre con DOD_BYPASS/);
});

test('T18 lo guardado antes en la misma rama también cuenta, y una pantalla que sólo trajo main no', () => {
  const x = run(LINE);
  assert.strictEqual(x.marker('complete-step', '3', '--approved', 'dale').status, 0);
  const m = x.read();
  git(x.d, 'checkout', '-q', 'main');
  put(x.d, 'src/pantallas/DeOtro.tsx', screen('<p>Hola</p>'));
  git(x.d, 'add', 'src'); git(x.d, 'commit', '-qm', 'otro trabajo');
  git(x.d, 'checkout', '-q', 'cambio');
  git(x.d, 'merge', '-q', '--no-edit', 'main');
  assert.strictEqual(mockupStep8(m, x.s).block, null, 'la pantalla nueva es de main');
  put(x.d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('<p>{aviso}</p>', ''));
  git(x.d, 'commit', '-qam', 'saca el aviso');
  assert.match(mockupStep8(m, x.s).block, /Catalogo\.tsx/, 'ya guardado, también se ve');
});

// 🔴 Falla con: una pantalla que cambia de verdad en el segundo repo de la historia, y nadie la mira.
test('T26 con la historia en un repo y el código en otro se miran los dos, y el que no se puede medir la pide', () => {
  const x = run(LINE);
  assert.strictEqual(x.marker('complete-step', '3', '--approved', 'dale').status, 0);
  const m = x.read();
  const otro = repo();
  const s = story(otro);
  put(x.d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('Catálogo de la librería', 'Libros'));
  put(otro, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('text-slate-900', 'text-slate-700'));
  assert.match(mockupStep8(m, s).note || 'la pide', /1 de texto, 1 de estilo/, 'suma lo de los dos');
  put(otro, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('<p>{aviso}</p>', ''));
  assert.match(mockupStep8(m, s).block || 'no la pide', /Catalogo\.tsx, renglón/, 'el cambio de verdad está en el otro');
  put(otro, 'src/pantallas/Catalogo.tsx', BASE.tsx);
  git(otro, 'branch', '-D', '-q', 'main');
  assert.match(mockupStep8(m, s).block || 'no la pide', /no pude medir qué cambió/);
});

// 🔴 Falla con: un texto cambiado en la pantalla que tapa un cambio de verdad en otro archivo del mismo trabajo.
test('T21 lo que cambia lo que se ve también se mide, esté donde esté; lo que no, no', () => {
  const x = run(LINE);
  assert.strictEqual(x.marker('complete-step', '3', '--approved', 'dale').status, 0);
  const m = x.read();
  put(x.d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('Catálogo de la librería', 'Libros'));
  for (const [rel, text] of [['docs/guia.md', '# hola\n'], ['src/pantallas/Catalogo.test.tsx', 'x\n'], ['.tycon/x.json', '{}\n'], ['specs/qa/x.json', '{}\n'], ['Api/Precio.cs', 'x\n'], ['azure-pipelines.yml', 'a: b\n'], ['.github/x.yml', 'a: b\n'],
    ['docs/assets/captura.png', 'x\n'], ['docs/guia.html', '<p>x</p>\n'], ['packages/uno/docs/ejemplo.json', '{}\n'],
    ['qa/1-1-guia-qa.html', '<p>x</p>\n'], ['Producto/specs/qa/1-mockup.html', '<p>x</p>\n'], ['historias/qa/1-mockup-review.json', '{}\n']]) put(x.d, rel, text);
  assert.strictEqual(mockupStep8(m, x.s).block, null, 'documentos, pruebas, historias, el arnés y un servidor no son la pantalla');
  for (const [rel, text] of [['estilos/global.css', '.a { display: none; }\n'], ['src/páginas/ficha.css', '.a { display: none; }\n'], ['estilos/tema.scss', '$a: 1;\n'], ['src/textos.ts', 'export const a = 1;\n'],
    ['src/Vieja.js', 'export const a = 1;\n'], ['public/idiomas/es.json', '{"a":"b"}\n'], ['index.html', '<p>hola</p>\n'], ['src/imagenes/logo.png', 'x\n'],
    ['locales/es.yml', 'guardar: Borrar\n'], ['src/i18n/es.po', 'x\n'], ['app/Textos.es.resx', '<a/>\n'], ['src/app/ayuda/page.mdx', '# hola\n'], ['pages/nosotros.mdx', '# hola\n'], ['.env.production', 'VITE_VER_PRECIOS=no\n'],
    ['app/docs/tema.css', '.a { display: none; }\n'], ['app/docs/cuenta.ts', 'export const a = 1;\n'], ['src/specs/datos.json', '{}\n'], ['docs/src/tema.css', '.a { display: none; }\n'], ['src/qa/datos.json', '{}\n'], ['locales/docs/es.json', '{}\n'], ['features/docs/datos.json', '{}\n'], ['config/qa/.env', 'A=1\n'], ['src/tema.pcss', '.a { display: none; }\n'], ['src/tema.styl', 'a\n'], ['Views/Inicio.cshtml', '<p>x</p>\n']]) {
    const f = put(x.d, rel, text);
    assert.match(mockupStep8(m, x.s).block || 'no la pide', new RegExp(`En ${rel}`), rel);
    fs.rmSync(f);
  }
});

// 🔴 Falla con: una plantilla, un estilo o una imagen que deja de compararse porque alguien sacó su extensión.
test('T27 cada clase de archivo que puede cambiar lo que se ve se compara', () => {
  const { pantallasDeLaLista } = require(path.join(SCRIPTS, 'lib', 'adhoc-screen.js'));
  const d = repo();
  const rutas = [...'css scss sass less pcss postcss styl stylus js jsx ts tsx mjs cjs mts cts vue svelte astro cshtml razor ejs hbs pug twig erb php'.split(' ').map((x) => `Cosas/uno.${x}`),
    ...'json svg htm html mdx'.split(' ').map((x) => `Cosas/dos.${x}`), ...'png jpg jpeg gif webp avif ico yml yaml po properties resx'.split(' ').map((x) => `assets/tres.${x}`)].map((rel) => path.join(d, rel));
  assert.deepStrictEqual(rutas.filter((f) => !pantallasDeLaLista(rutas, { loQueInfluye: true }).includes(f)), []);
  assert.deepStrictEqual(pantallasDeLaLista(['Cosas/uno.cs', 'Cosas/uno.sql', 'Cosas/uno.md'].map((rel) => path.join(d, rel)), { loQueInfluye: true }), [], 'lo del servidor y los documentos, no');
});

test('T19 sin poder medir contra main, pide la maqueta', () => {
  const x = run(LINE);
  assert.strictEqual(x.marker('complete-step', '3', '--approved', 'dale').status, 0);
  git(x.d, 'branch', '-D', '-q', 'main');
  assert.match(mockupStep8(x.read(), x.s).block, /no pude medir qué cambió/);
});

test('T20 el comando suelto contesta lo mismo: 0 si no pide maqueta, 1 si la pide', () => {
  const d = repo();
  const ver = () => spawnSync(process.execPath, [path.join(SCRIPTS, 'mockup.js'), 'screen-change', '--repo', d], { encoding: 'utf8', windowsHide: true });
  put(d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('text-slate-900', 'text-slate-700'));
  let r = ver();
  assert.deepStrictEqual([r.status, /no pide maqueta/.test(r.stdout)], [0, true], r.stdout + r.stderr);
  const e = repo({ 'src/páginas/Año.tsx': screen('<p>Hola</p>') });
  put(e, 'src/páginas/Año.tsx', screen('<p>Chau</p>'));
  const conAcentos = spawnSync(process.execPath, [path.join(SCRIPTS, 'mockup.js'), 'screen-change', '--repo', e], { encoding: 'utf8', windowsHide: true });
  assert.strictEqual(conAcentos.status, 0, `una ruta con acentos se lee igual: ${conAcentos.stdout}`);
  put(d, 'src/pantallas/Catalogo.tsx', BASE.tsx.replace('text-slate-900', 'hidden'));
  r = ver();
  assert.deepStrictEqual([r.status, /pide maqueta — src\/pantallas\/Catalogo\.tsx, renglón 15/.test(r.stdout)], [1, true], r.stdout + r.stderr);
});

// 🔴 Falla con: una historia que sólo arregla la prueba de una pantalla y no avanza sin una maqueta.
test('T23 una prueba en las listas de la historia no pide la maqueta; una pantalla al lado, o una prueba de navegador que se crea, sí', () => {
  const d = repo();
  const { storyTouchesUi } = require(path.join(SCRIPTS, 'lib', 'ui-signal.js'));
  const pide = (modify, create = []) => {
    const list = (key, files) => (files.length ? [`${key}:`, ...files.map((f) => `  - ${f}`)] : []);
    const f = put(d, 'specs/story-1-2-x.md', ['---', 'story: "1.2"', 'title: "La cuenta del precio en el frontend"', 'status: in-progress', ...list('files_to_create', create), ...list('files_to_modify', modify), '---', '# S', ''].join('\n'));
    return { maqueta: screenStory(f).screen, otros: storyTouchesUi(fs.readFileSync(f, 'utf8'), d) };
  };
  for (const prueba of ['src/precios.test.jsx', '"src/precios.test.tsx (caso del redondeo)"', '(Producto/FrontEnd) src/precios.test.ts', 'src/__tests__/precios.jsx', 'src/app/(ventas)/precios.spec.tsx', 'tests/precios.vue']) {
    assert.deepStrictEqual(pide([prueba, 'Api/Precio.cs']), { maqueta: false, otros: true }, `${prueba}: sólo deja de pedirse la maqueta`);
    assert.strictEqual(pide([prueba, 'src/precios.jsx']).maqueta, true, `${prueba}, con una pantalla al lado`);
    assert.strictEqual(pide([`${prueba} y src/precios.jsx`]).maqueta, true, `${prueba}, con una pantalla en el mismo renglón`);
  }
  for (const pegadas of ['src/Login.tsx;src/Login.test.tsx', 'src/Login.tsx|src/Login.test.tsx', 'src/Login.tsx->src/Login.test.tsx', 'src/Login.tsx→src/Login.test.tsx', 'src/Login.tsx+src/Login.test.tsx', 'src/Login.tsx/Login.test.tsx']) {
    assert.strictEqual(pide([pegadas]).maqueta, true, `una pantalla y su prueba, pegadas: ${pegadas}`);
  }
  assert.strictEqual(pide(['src/app/tests/page.tsx']).maqueta, true, 'una carpeta con ese nombre adentro de la aplicación es una pantalla');
  assert.strictEqual(pide(['Api/Precio.cs'], ['e2e/precios.spec.ts']).maqueta, true, 'una prueba de navegador que se crea es un recorrido de la pantalla');
});

// 🔴 Falla con: una persona que aprueba una y otra vez el mismo plan, porque la firma guardada busca una maqueta que no hay.
test('T24 la aprobación guardada mientras faltan acciones extra vale también sin maqueta, y con otro plan no', () => {
  const x = run(LINE);
  assert.strictEqual(x.marker('complete-step', '3', '--approved', 'dale').status, 0);
  const m = x.read();
  // como lo deja el click cuando alrededor del paso hay acciones extra por correr: firmado y todavía abierto
  const abierta = { ...m, stepsCompleted: [0, 1, 2], stepsPending: [3, 4, 5, 6, 7, 8], planApproval: { ...m.planApproval, stepOpen: `${m.storyId} ${m.startedAt}` } };
  fs.writeFileSync(x.file, JSON.stringify(abierta));
  let r = x.marker('complete-step', '3');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /el plan ya lo aprobó una persona y no cambió/);
  assert.strictEqual(x.read().mockupDecision.textAndStyle, 'el título dice «Libros»', 'sigue anotado, para comprobarlo al final');
  // con una maqueta ya aprobada manda ella: si no es la que se firmó, o no está, se firma de nuevo
  fs.writeFileSync(x.file, JSON.stringify({ ...abierta, mockupApproval: { ...m.planApproval, file: 'x-mockup.html', sha256: 'a'.repeat(64) } }));
  assert.strictEqual(x.marker('complete-step', '3').status, 1);
  fs.writeFileSync(x.file, JSON.stringify(abierta));
  fs.appendFileSync(x.planFile, '\nY otra cosa.\n');
  r = x.marker('complete-step', '3');
  assert.strictEqual(r.status, 1, r.stderr);
});

// 🔴 Falla con: una organización que pide menos pruebas de navegador y deja de ver una pantalla de Vue o de Svelte que cambió.
test('T25 la regla de la organización sobre qué pantallas llevan prueba de navegador no achica lo que se compara', () => {
  const stack = require(path.join(SCRIPTS, 'lib', 'stack-config.js'));
  const deFabrica = stack.orgRules;
  const x = run(LINE);
  assert.strictEqual(x.marker('complete-step', '3', '--approved', 'dale').status, 0);
  const m = x.read();
  try {
    for (const regla of ['ui', 'react', 'off']) {
      stack.orgRules = (...args) => { const r = deFabrica(...args); return { ...r, rules: { ...r.rules, screen_test: { ...r.rules.screen_test, value: regla } } }; };
      for (const rel of ['src/Inicio.vue', 'src/Inicio.svelte', 'src/docs/Nueva.tsx']) {
        const f = put(x.d, rel, '<p>hola</p>\n');
        assert.match(mockupStep8(m, x.s).block || 'no la pide', new RegExp(`En ${rel}`), `${regla}: ${rel}`);
        fs.rmSync(f);
      }
    }
  } finally { stack.orgRules = deFabrica; }
});
