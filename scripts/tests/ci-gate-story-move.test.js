'use strict';
/**
 * La mudanza de historias de un repo a otro (T-1191). Un producto pasa historias ya cerradas de un repo a otro con su
 * texto igual y su evidencia. En el destino cada una aparece nueva en `done`, y el portón le pide todo lo de un cierre:
 * firmas y registros que la historia ya tuvo en el repo de origen.
 *
 * La salida, por decisión del dueño (16/12): el pedido de la mudanza trae un manifiesto
 * (`.tycon/story-moves/<nombre>.json`) con el repo y el commit de origen y la huella de cada archivo. El dueño del código
 * aprueba ese pedido en la plataforma, y ésa es la firma. El portón trata como «ya estaba» la historia idéntica a lo que
 * dice el manifiesto. Una historia distinta, con otra evidencia, que ya estaba en el repo, o un manifiesto de otro
 * pedido sigue frenando.
 *
 * Repos de juguete en una carpeta temporal, sin red. Nombres inventados (acme).
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GATE = path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js');
const TOOL = path.join(ROOT, 'scripts', 'tools', 'story-move-manifest.js');
const gate = require(GATE);

const HOY = '2026-12-16';
const STORY = (extra = '') => `---\nstory: "A-1"\nepic: "A"\nstatus: done\n${extra}---\n# Historia A-1 de acme\n\nTexto de la historia.\n`;
const EVIDENCIA = '# A-1 humo\n\nverdict: PASS\n';
const CORRIDA = '# hallazgos\n\nnada\n';

function carpetaTemporal(t, prefijo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function repo(t, prefijo) {
  const dir = carpetaTemporal(t, prefijo);
  const correr = (args) => execFileSync('git', ['-C', dir, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'maintenance.auto=false', ...args], {
    stdio: 'pipe', encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-10T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-10T12:00:00Z' },
  });
  const escribir = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), txt); };
  const r = { dir, escribir, git: (...a) => correr(a) };
  r.commit = () => { correr(['add', '-A']); correr(['commit', '-q', '-m', 'x']); return r.cabeza(); };
  r.cabeza = () => correr(['rev-parse', 'HEAD']).trim();
  correr(['init', '-q', '-b', 'main', '.']);
  escribir('README.md', 'acme\n');
  r.base = r.commit();
  return r;
}

const huella = (txt) => crypto.createHash('sha256').update(Buffer.from(txt)).digest('hex');

/** Los archivos de la mudanza: la historia y su evidencia, con el texto que tenían en el origen. */
const MUDADOS = {
  'specs/stories/a-1.md': { from: 'specs/a-1.md', txt: STORY() },
  '.advisors/dod-runtime/A-1-20261001.md': { from: '.advisors/dod-runtime/A-1-20261001.md', txt: EVIDENCIA },
  '.advisors/pipeline-runs/A-1-20261001T000000Z/findings.md': { from: '.advisors/pipeline-runs/A-1-20261001T000000Z/findings.md', txt: CORRIDA },
};

function manifiesto(archivos = MUDADOS) {
  return JSON.stringify({
    v: 1,
    source: { repo: 'acme/backend', commit: 'a'.repeat(40) },
    files: Object.entries(archivos).map(([p, a]) => ({ path: p, from: a.from, sha256: huella(a.txt) })),
  }, null, 2);
}

/** Un repo destino con la mudanza en un commit sobre la base. `cambios`: lo que difiere del origen. */
function mudanza(t, { conManifiesto = true, archivos = MUDADOS, enDestino = {}, manifiestoTexto } = {}) {
  const r = repo(t, 'cigate-mudanza-');
  for (const [p, a] of Object.entries(MUDADOS)) r.escribir(p, a.txt);
  for (const [p, txt] of Object.entries(enDestino)) r.escribir(p, txt);
  if (conManifiesto) r.escribir('.tycon/story-moves/acme-parte-2.json', manifiestoTexto || manifiesto(archivos));
  r.commit();
  return r;
}

const revisar = (r, o = {}) => gate.revisar({ repo: r.dir, base: o.base || r.base, staged: !!o.staged, hoy: HOY });
const reglas = (lista) => (lista || []).map((h) => h.regla);
const deLaHistoria = (res) => (res.hallazgos || []).filter((h) => h.archivo === 'specs/stories/a-1.md' || h.story === 'A-1');

test('T1 Mudanza_SinManifiesto_Frena — la historia mudada sin manifiesto pide todo lo de un cierre (lo de hoy)', (t) => {
  const res = revisar(mudanza(t, { conManifiesto: false }));
  assert.ok(deLaHistoria(res).length, `sin manifiesto frena: ${JSON.stringify(res.hallazgos)}`);
  assert.deepStrictEqual(res.mudanzas || [], []);
});

test('T2 Mudanza_ConManifiesto_Pasa — la historia y su evidencia idénticas al manifiesto cuentan como «ya estaba»', (t) => {
  const res = revisar(mudanza(t));
  assert.deepStrictEqual(reglas(res.hallazgos), [], JSON.stringify(res.hallazgos));
  assert.strictEqual((res.mudanzas || []).length, 1, JSON.stringify(res.mudanzas));
  const m = res.mudanzas[0];
  assert.strictEqual(m.story, 'A-1');
  assert.strictEqual(m.archivo, 'specs/stories/a-1.md');
  assert.strictEqual(m.origen.repo, 'acme/backend');
  assert.deepStrictEqual(res.revisadas, [], 'una mudanza no es una transición');
  const v = res.verificacion.find((x) => x.chequeo === 'mudanza' && x.archivo === 'specs/stories/a-1.md');
  assert.ok(v, 'el chequeo de la mudanza figura en verificacion');
  assert.notStrictEqual(v.nivel, gate.NIVELES.SERVIDOR, 'la mudanza no la verifica el servidor: la vale la aprobación del pedido');
});

test('T3 HistoriaDistinta_Frena — una historia con otro texto que el manifiesto frena por la mudanza y por sus reglas', (t) => {
  const res = revisar(mudanza(t, { enDestino: { 'specs/stories/a-1.md': STORY().replace('Texto de la historia.', 'Otro texto.') } }));
  assert.ok(reglas(res.hallazgos).includes('mudanza-no-coincide'), JSON.stringify(res.hallazgos));
  assert.deepStrictEqual(res.mudanzas || [], []);
  assert.ok(deLaHistoria(res).some((h) => h.regla !== 'mudanza-no-coincide'), 'la historia vuelve a sus reglas de siempre');
});

test('T4 OtraEvidencia_Frena — evidencia cambiada, o evidencia que el manifiesto no trae, no se acepta como mudanza', (t) => {
  const cambiada = revisar(mudanza(t, { enDestino: { '.advisors/dod-runtime/A-1-20261001.md': '# A-1 humo\n\nverdict: PASS (editada)\n' } }));
  assert.ok(reglas(cambiada.hallazgos).includes('mudanza-no-coincide'), JSON.stringify(cambiada.hallazgos));
  assert.deepStrictEqual(cambiada.mudanzas || [], []);

  const extra = revisar(mudanza(t, { enDestino: { '.advisors/pipeline-runs/A-1-20261216T000000Z/findings.md': 'otra corrida\n' } }));
  assert.deepStrictEqual(extra.mudanzas || [], [], 'una corrida que el manifiesto no trae: la historia no es la mudada');
  assert.ok(deLaHistoria(extra).length, `vuelve a sus reglas y frena: ${JSON.stringify(extra.hallazgos)}`);
  assert.ok(reglas(extra.avisos).includes('mudanza-no-aplica'), JSON.stringify(extra.avisos));
});

test('T5 ManifiestoDeOtroPedido_NoCuenta — un manifiesto que ya estaba en la base no acepta historias nuevas', (t) => {
  const r = repo(t, 'cigate-mudanza-vieja-');
  r.escribir('.tycon/story-moves/acme-parte-2.json', manifiesto());
  const base = r.commit();
  for (const [p, a] of Object.entries(MUDADOS)) r.escribir(p, a.txt);
  r.commit();
  const res = revisar(r, { base });
  assert.deepStrictEqual(res.mudanzas || [], []);
  assert.ok(deLaHistoria(res).length, JSON.stringify(res.hallazgos));
});

test('T6 HistoriaQueYaEstaba_NoEsMudanza — una historia del repo que pasa a done no se tapa con un manifiesto', (t) => {
  const r = repo(t, 'cigate-mudanza-cierre-');
  r.escribir('specs/stories/a-1.md', STORY().replace('status: done', 'status: in-progress'));
  const base = r.commit();
  for (const [p, a] of Object.entries(MUDADOS)) r.escribir(p, a.txt);
  r.escribir('.tycon/story-moves/acme-parte-2.json', manifiesto());
  r.commit();
  const res = revisar(r, { base });
  assert.deepStrictEqual(res.mudanzas || [], []);
  assert.ok(reglas(res.hallazgos).includes('mudanza-no-coincide'), `el manifiesto nombra un archivo que no es nuevo: ${JSON.stringify(res.hallazgos)}`);
  assert.ok(deLaHistoria(res).some((h) => h.regla !== 'mudanza-no-coincide'), 'la historia vuelve a sus reglas de siempre');
});

test('T7 MudanzaExenta_SinConstancia — una exención que la historia ya traía del origen no pide constancia', (t) => {
  const exenta = STORY('advisors_exempt: true\nadvisors_exempt_reason: "cerrada antes del pipeline"\n');
  const archivos = { ...MUDADOS, 'specs/stories/a-1.md': { from: 'specs/a-1.md', txt: exenta } };
  const res = revisar(mudanza(t, { archivos, enDestino: { 'specs/stories/a-1.md': exenta } }));
  assert.deepStrictEqual(reglas(res.hallazgos), [], JSON.stringify(res.hallazgos));
  assert.strictEqual((res.mudanzas || []).length, 1);

  const sin = revisar(mudanza(t, { conManifiesto: false, enDestino: { 'specs/stories/a-1.md': exenta } }));
  assert.ok(reglas(sin.hallazgos).includes('exencion-sin-constancia'), 'sin manifiesto, la exención pide su constancia como hoy');
});

test('T8 ManifiestoIlegible_Frena — un manifiesto que no se lee frena y no acepta nada', (t) => {
  for (const texto of ['{ no es json', JSON.stringify({ v: 1, files: [] }), JSON.stringify({ v: 1, source: { repo: 'acme/backend', commit: 'x' }, files: [{ path: 'specs/stories/a-1.md', sha256: 'corto' }] })]) {
    const res = revisar(mudanza(t, { manifiestoTexto: texto }));
    assert.ok(reglas(res.hallazgos).includes('mudanza-ilegible'), `${texto}: ${JSON.stringify(res.hallazgos)}`);
    assert.deepStrictEqual(res.mudanzas || [], []);
  }
});

test('T9 Mudanza_AntesDelCommit — con --staged la mudanza se reconoce igual', (t) => {
  const r = repo(t, 'cigate-mudanza-staged-');
  for (const [p, a] of Object.entries(MUDADOS)) r.escribir(p, a.txt);
  r.escribir('.tycon/story-moves/acme-parte-2.json', manifiesto());
  r.git('add', '-A');
  const res = revisar(r, { staged: true });
  assert.deepStrictEqual(reglas(res.hallazgos), [], JSON.stringify(res.hallazgos));
  assert.strictEqual((res.mudanzas || []).length, 1);
});

test('T10 Herramienta_ArmaElManifiesto — compara con el commit de origen y deja afuera lo que no es idéntico', (t) => {
  const origen = repo(t, 'mudanza-origen-');
  for (const a of Object.values(MUDADOS)) origen.escribir(a.from, a.txt);
  const commit = origen.commit();
  const destino = repo(t, 'mudanza-destino-');
  for (const [p, a] of Object.entries(MUDADOS)) destino.escribir(p, a.txt);
  destino.escribir('specs/stories/b-2.md', '---\nstory: "B-2"\nstatus: done\n---\n# no está en el origen\n');
  destino.git('add', '-A');
  const out = spawnSync(process.execPath, [TOOL, '--from', origen.dir, '--commit', commit, '--to', destino.dir, '--source-name', 'acme/backend', '--name', 'acme-parte-2', '--json'], { encoding: 'utf8' });
  assert.strictEqual(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.deepStrictEqual(r.missing, ['specs/stories/b-2.md']);
  const m = JSON.parse(fs.readFileSync(path.join(destino.dir, '.tycon/story-moves/acme-parte-2.json'), 'utf8'));
  assert.strictEqual(m.source.commit, commit);
  assert.strictEqual(m.source.repo, 'acme/backend');
  assert.deepStrictEqual(m.files.map((f) => f.path).sort(), Object.keys(MUDADOS).sort());
  assert.strictEqual(m.files.find((f) => f.path === 'specs/stories/a-1.md').from, 'specs/a-1.md');

  // el manifiesto que arma la herramienta es el que acepta el portón
  destino.git('rm', '-q', '--cached', 'specs/stories/b-2.md');
  fs.rmSync(path.join(destino.dir, 'specs/stories/b-2.md'));
  destino.commit();
  const res = gate.revisar({ repo: destino.dir, base: destino.base, staged: false, hoy: HOY });
  assert.deepStrictEqual(reglas(res.hallazgos), [], JSON.stringify(res.hallazgos));
  assert.strictEqual((res.mudanzas || []).length, 1);
});

/** Una historia del repo (en `base`) que el pedido mueve a la ruta de la mudanza y pasa a done, con su manifiesto. */
function historiaDelRepoMovida(t, { antes, preparar } = {}) {
  const r = repo(t, 'cigate-mudanza-trampa-');
  r.escribir('specs/a-1.md', antes || STORY().replace('status: done', 'status: in-progress'));
  if (preparar) preparar(r);
  const base = r.commit();
  return { r, base };
}

test('T11 RenombreDisfrazado_Frena — un .gitattributes del pedido no esconde que el número ya estaba', (t) => {
  const { r, base } = historiaDelRepoMovida(t);
  r.git('rm', '-q', 'specs/a-1.md');
  r.escribir('docs/copia.txt', STORY().replace('status: done', 'status: in-progress'));
  r.escribir('.gitattributes', 'specs/a-1.md -diff\n*.md -diff\n');
  for (const [p, a] of Object.entries(MUDADOS)) r.escribir(p, a.txt);
  r.escribir('.tycon/story-moves/acme-parte-2.json', manifiesto());
  r.commit();
  for (const staged of [false]) {
    const res = revisar(r, { base, staged });
    assert.deepStrictEqual(res.mudanzas || [], [], JSON.stringify(res.mudanzas));
    assert.ok(deLaHistoria(res).length, JSON.stringify(res.hallazgos));
  }
});

test('T12 NumeroDeLaBaseEscritoDistinto_Frena — comillas, espacios, comentario, CRLF o mayúsculas no cambian el número', (t) => {
  for (const linea of ['story: "A-1"  # nota\r\n', 'story: " A-1 "\n', "story: 'a-1'\n", 'story: A-1\r\n']) {
    const { r, base } = historiaDelRepoMovida(t, { antes: `---\n${linea}status: in-progress\n---\n# vieja\n` });
    r.git('rm', '-q', 'specs/a-1.md');
    for (const [p, a] of Object.entries(MUDADOS)) r.escribir(p, a.txt);
    r.escribir('.tycon/story-moves/acme-parte-2.json', manifiesto());
    r.commit();
    const res = revisar(r, { base });
    assert.deepStrictEqual(res.mudanzas || [], [], `${JSON.stringify(linea)}: ${JSON.stringify(res.mudanzas)}`);
  }
});

test('T13 ConfigDeGrep_NoApagaElChequeo — números de renglón, columna o color en la config de git no esconden el número', (t) => {
  const { r, base } = historiaDelRepoMovida(t);
  for (const [k, v] of [['grep.lineNumber', 'true'], ['grep.column', 'true'], ['color.grep', 'always'], ['grep.fullName', 'true']]) r.git('config', k, v);
  r.git('rm', '-q', 'specs/a-1.md');
  for (const [p, a] of Object.entries(MUDADOS)) r.escribir(p, a.txt);
  r.escribir('.tycon/story-moves/acme-parte-2.json', manifiesto());
  r.commit();
  assert.deepStrictEqual(revisar(r, { base }).mudanzas || [], []);
});

test('T14 NumeroQueEntroAMainDespues_Frena — un número que la base sumó después de abrir la rama también cuenta', (t) => {
  const r = repo(t, 'cigate-mudanza-main-');
  const raiz = r.base;
  r.git('checkout', '-q', '-b', 'mudanza');
  for (const [p, a] of Object.entries(MUDADOS)) r.escribir(p, a.txt);
  r.escribir('.tycon/story-moves/acme-parte-2.json', manifiesto());
  r.commit();
  r.git('checkout', '-q', 'main');
  r.escribir('specs/otra/a-1.md', STORY().replace('status: done', 'status: in-progress'));
  const main = r.commit();
  r.git('checkout', '-q', 'mudanza');
  assert.ok(raiz);
  assert.deepStrictEqual(revisar(r, { base: main }).mudanzas || [], []);
});

test('T15 OrigenConRenglones_Ilegible — el nombre del origen no puede inyectar renglones en la salida', (t) => {
  const texto = JSON.stringify({ v: 1, source: { repo: 'acme\n::error::falso', commit: 'a'.repeat(40) }, files: JSON.parse(manifiesto()).files });
  const res = revisar(mudanza(t, { manifiestoTexto: texto }));
  assert.ok(reglas(res.hallazgos).includes('mudanza-ilegible'), JSON.stringify(res.hallazgos));
});

test('T16 Herramienta_RenombreYBase — no mete un renombre interno y dice qué pasa con la base', (t) => {
  const origen = repo(t, 'mudanza-origen2-');
  for (const a of Object.values(MUDADOS)) origen.escribir(a.from, a.txt);
  origen.escribir('docs/guia.md', 'una guía\n');
  const commit = origen.commit();
  const destino = repo(t, 'mudanza-destino2-');
  destino.escribir('docs/guia.md', 'una guía\n');
  const base = destino.commit();
  destino.git('mv', 'docs/guia.md', 'docs/guia-nueva.md');
  for (const [p, a] of Object.entries(MUDADOS)) destino.escribir(p, a.txt);
  destino.commit();
  const sinBase = spawnSync(process.execPath, [TOOL, '--from', origen.dir, '--commit', commit, '--to', destino.dir, '--name', 'x', '--json'], { encoding: 'utf8' });
  assert.strictEqual(sinBase.status, 1);
  assert.match(sinBase.stderr, /--base/, 'con la mudanza commiteada y sin --base, lo dice');
  const out = spawnSync(process.execPath, [TOOL, '--from', origen.dir, '--commit', commit, '--to', destino.dir, '--name', 'x', '--base', base, '--json'], { encoding: 'utf8' });
  assert.strictEqual(out.status, 0, out.stderr);
  const m = JSON.parse(fs.readFileSync(path.join(destino.dir, '.tycon/story-moves/x.json'), 'utf8'));
  assert.ok(!m.files.some((f) => f.path === 'docs/guia-nueva.md'), 'un renombre interno no va al manifiesto');
});
