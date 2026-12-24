'use strict';
// retired-escape-docs.test.js — ninguna guía ofrece un escape que ya no apaga nada.
//
// Lo que no se puede perder:
//   · la lista de escapes retirados sale de las firmas retiradas del catálogo (RETIRED de scripts/lib/signatures.js, los
//     que empiezan con «escape:»), nunca de una lista escrita acá: un escape que se retire después entra solo;
//   · un escape retirado ya no es firma del catálogo: no se pide, no está en las tablas de la guía ni en lo que sólo se
//     firma en la terminal;
//   · cada párrafo, viñeta o fila de tabla de los .md publicados que nombra un escape retirado dice que ya no apaga nada,
//     o figura en EXCEPCIONES con su archivo, un fragmento de su texto y el motivo; una excepción cuyo texto ya no
//     aparece hace fallar la prueba;
//   · las guías que ofrecían esos escapes como salida dicen la de hoy: la emergencia que la persona firma en su terminal;
//   · un perfil del equipo que nombra un escape retirado se sigue leyendo: el lector lo saca de la lista, avisa y deja las
//     demás firmas como estaban;
//   · sin escapes retirados en el catálogo, o sin guías que recorrer, la prueba sale roja: no da verde sin medir.
//
// Cubre sólo los escapes retirados del catálogo: una afirmación nueva sobre otra cosa sigue sin control.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const CATALOGO = path.join(RAIZ, 'scripts', 'lib', 'signatures.js');

// lo que dice que el escape ya no apaga nada, en castellano o en inglés
const MARCA = /ya no|ya nada|no apaga|no lo acepta|retirad|no longer|retired/i;
// las carpetas y los archivos de la raíz que se publican como guía
const CARPETAS = ['guides', 'skills', 'agents', 'commands', 'packs'];
const DE_LA_RAIZ = /^(INSTALL\.md|README.*\.md)$/;

// Los párrafos que nombran un escape retirado por otro motivo legítimo. El fragmento se busca con los espacios y los
// saltos de línea juntados en uno: no depende del número de línea.
const EXCEPCIONES = [
  { archivo: 'guides/safety-guard.md', fragmento: 'lo aceptan `TYCON_SAFETY_OFF`, `TYCON_PROD_LINT`, la emergencia ni saltear el pase adversarial',
    motivo: 'dice qué no se aprueba con un click; que esas variables ya no apagan nada lo dice la sección de la emergencia' },
  { archivo: 'guides/safety-guard.md', fragmento: 'reescribió el comando con `TYCON_SAFETY_OFF=1` por su cuenta y commiteó',
    motivo: 'el caso que explica por qué el freno tiene una sola salida, contado en pasado' },
  { archivo: 'guides/safety-guard.en.md', fragmento: '`TYCON_SAFETY_OFF`, `TYCON_PROD_LINT`, the emergency and skipping the adversarial pass do not accept it',
    motivo: 'la misma frase que en castellano: dice qué no se aprueba con un click; lo demás lo dice la sección de la emergencia' },
  { archivo: 'guides/safety-guard.en.md', fragmento: 'rewrote the command with `TYCON_SAFETY_OFF=1` on its own and committed',
    motivo: 'el mismo caso que en castellano, contado en pasado' },
  { archivo: 'skills/tycon-pipeline/SKILL.md', fragmento: '`STOP_AUTONOMY` · `TYCON_NO_DEEP_REVIEW` ·',
    motivo: 'la lista de variables del pipeline: TYCON_NO_DEEP_REVIEW sigue siendo un pedido de saltear el pase, que sin la firma adversarial-skip corre igual; lo retirado es su firma' },
];

/** Los escapes retirados del catálogo: id, nombre de la variable y qué hacía. Lanza si no hay ninguno. */
function retirados(cat) {
  const r = Object.entries(cat.RETIRED || {}).filter(([id]) => id.startsWith('escape:'))
    .map(([id, hacia]) => ({ id, nombre: id.replace(/^escape:/, ''), hacia }));
  if (!r.length) throw new Error('la prueba no mide nada: el catálogo de firmas no trae ningún escape retirado');
  return r;
}

/** Los .md publicados bajo `raiz`, como rutas relativas. Lanza si no encuentra ninguno. */
function guiasPublicadas(raiz) {
  const out = [];
  const recorrer = (rel) => {
    let entradas;
    try { entradas = fs.readdirSync(path.join(raiz, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const hijo = path.posix.join(rel, e.name);
      if (e.isDirectory()) recorrer(hijo);
      else if (e.isFile() && e.name.endsWith('.md')) out.push(hijo);
    }
  };
  for (const c of CARPETAS) recorrer(c);
  let raices = [];
  try { raices = fs.readdirSync(raiz); } catch { raices = []; }
  for (const f of raices) if (DE_LA_RAIZ.test(f)) out.push(f);
  if (!out.length) throw new Error(`la prueba no mide nada: no encontré ningún .md publicado en ${raiz}`);
  return out.sort();
}

/**
 * Las unidades de lectura de un .md: un párrafo, una viñeta con sus renglones de continuación, una fila de tabla, un
 * título o un bloque de código entero. Cada una con su primer renglón.
 */
function unidades(texto) {
  const out = [];
  let cur = null;
  let enCodigo = false;
  const cerrar = () => { if (cur) out.push(cur); cur = null; };
  texto.split('\n').forEach((l, i) => {
    const n = i + 1;
    if (/^\s*(```|~~~)/.test(l)) {
      if (!enCodigo) { cerrar(); cur = { linea: n, texto: l }; enCodigo = true; } else { cur.texto += `\n${l}`; enCodigo = false; cerrar(); }
      return;
    }
    if (enCodigo) { cur.texto += `\n${l}`; return; }
    if (!l.trim()) { cerrar(); return; }
    if (/^#{1,6}\s/.test(l)) { cerrar(); out.push({ linea: n, texto: l }); return; }
    if (!cur || /^\s*([-*+]\s|\d+[.)]\s|\|)/.test(l)) { cerrar(); cur = { linea: n, texto: l }; return; }
    cur.texto += `\n${l}`;
  });
  cerrar();
  return out;
}

const plano = (t) => t.replace(/\s+/g, ' ');

/**
 * Los párrafos que ofrecen un escape retirado: lo nombran sin decir que ya no apaga nada y no son una excepción.
 * Devuelve los hallazgos (`archivo:línea: …`) y las excepciones que no encontraron su texto.
 */
function ofrecimientos(raiz, nombres, excepciones = EXCEPCIONES) {
  const nombra = new RegExp(`\\b(${nombres.join('|')})\\b`);
  const hallazgos = [];
  const usadas = new Set();
  for (const rel of guiasPublicadas(raiz)) {
    const texto = fs.readFileSync(path.join(raiz, rel), 'utf8');
    for (const u of unidades(texto)) {
      if (!nombra.test(u.texto)) continue;
      const exc = excepciones.find((e) => e.archivo === rel && plano(u.texto).includes(e.fragmento));
      if (exc) { usadas.add(exc); continue; }
      if (MARCA.test(u.texto)) continue;
      hallazgos.push(`${rel}:${u.linea}: ${plano(u.texto).slice(0, 160)}`);
    }
  }
  const huerfanas = excepciones.filter((e) => !usadas.has(e)).map((e) => `${e.archivo}: «${e.fragmento}» (${e.motivo})`);
  return { hallazgos, huerfanas };
}

/** El tramo de un texto desde el renglón que matchea `inicio` hasta antes del que matchea `fin`. */
function tramo(texto, inicio, fin) {
  const lineas = texto.split('\n');
  const i = lineas.findIndex((l) => inicio.test(l));
  assert.ok(i >= 0, `no encontré ${inicio}`);
  let j = lineas.findIndex((l, k) => k > i && fin.test(l));
  if (j < 0) j = lineas.length;
  return plano(lineas.slice(i, j).join('\n'));
}

const EMERGENCIA = 'harness.js sign emergency';

test('Cursor_ElEscapeEnPasado (T5) @story-8.261 @ac-5', () => {
  for (const [rel, idioma] of [['guides/integrations/cursor.md', 'es'], ['guides/integrations/cursor.en.md', 'en']]) {
    const t = leer(rel);
    const es = idioma === 'es';
    const resumen = tramo(t, es ? /^- \*\*El modelo «Auto»/ : /^- \*\*The «Auto» model/, /^(- \*\*|$)/);
    assert.match(resumen, es ? /esquivó/ : /got around/, `${rel}: el resumen cuenta el caso en pasado`);
    assert.match(resumen, es ? /ya no apaga nada/ : /no longer turns anything off/, `${rel}: el resumen dice que la variable ya no apaga nada`);
    const adv = tramo(t, es ? /^## Advertencias/ : /^## Warnings/, /^## /);
    const freno = adv.split(es ? '- **El plan gratis' : '- **The free plan')[0];
    assert.match(freno, es ? /ya no apaga nada/ : /no longer turns anything off/, `${rel}: la advertencia dice que la variable ya no apaga nada`);
    assert.match(freno, es ? /única salida del freno es la emergencia/ : /only way out is the emergency/, `${rel}: nombra la emergencia como única salida`);
    assert.match(freno, es ? /firma en su terminal/ : /signs in their own terminal/, `${rel}: la emergencia la firma la persona en su terminal`);
    assert.match(freno, es ? /carpeta de estado/ : /state folder/, `${rel}: cita el límite de la emergencia`);
    assert.match(freno, /\.\.\/safety-guard\.md/, `${rel}: enlaza la guía del freno`);
    assert.ok(!plano(t).includes('Lo cierra otra story en curso'), `${rel}: todavía dice que lo cierra otra story`);
    assert.ok(!plano(t).includes('Another story in progress closes it'), `${rel}: todavía dice que lo cierra otra story`);
  }
});

test('Install_LaFilaDelFrenoDeSeguridad (T6) @story-8.261 @ac-6', () => {
  const fila = leer('INSTALL.md').split('\n').find((l) => l.startsWith('| `safety-guard-pre.sh` |'));
  assert.ok(fila, 'INSTALL.md no tiene la fila de safety-guard-pre.sh');
  const escape = fila.split(' | ').slice(-1)[0];
  assert.match(escape, /`TYCON_SAFETY_GUARD=0`/);
  assert.ok(escape.includes(EMERGENCIA), `la columna del escape no nombra ${EMERGENCIA}: ${escape}`);
  assert.match(escape, /terminal/);
  assert.doesNotMatch(fila, /TYCON_SAFETY_OFF/, 'la fila todavía ofrece TYCON_SAFETY_OFF');
});

test('Piezas_LaSeccionDelFreno (T7) @story-8.261 @ac-7', () => {
  const s = tramo(leer('guides/maintaining/pieces-in-detail.md'), /^## guides\/safety-guard\.md$/, /^## /);
  assert.match(s, /`TYCON_SAFETY_GUARD=0`/);
  assert.ok(s.includes(EMERGENCIA), `la sección no nombra ${EMERGENCIA}`);
  assert.match(s, /firma en su terminal/);
  assert.doesNotMatch(s, /escape por comando \(`TYCON_SAFETY_OFF=1/, 'la sección todavía ofrece TYCON_SAFETY_OFF como escape');
  if (s.includes('TYCON_SAFETY_OFF')) assert.match(s, /`TYCON_SAFETY_OFF=1` ya no apaga nada/);
});

test('Ollama_LosTresEscapes (T8) @story-8.261 @ac-8', () => {
  for (const [rel, idioma] of [['guides/integrations/ollama.md', 'es'], ['guides/integrations/ollama.en.md', 'en']]) {
    const es = idioma === 'es';
    const adv = leer(rel).split(es ? '\n## Advertencias\n' : '\n## Warnings\n')[1];
    assert.ok(adv, `${rel}: no tiene la sección de advertencias`);
    const v = plano(adv.split('\n- **')[1] || '');
    assert.match(v, /`TYCON_SAFETY_OFF` (y|and) `TYCON_PROD_LINT`/, `${rel}: no nombra los dos retirados juntos`);
    assert.match(v, es ? /ya no apagan nada, aunque se firmen/ : /no longer turn anything off, even if someone signs them/, `${rel}: no dice que los retirados ya no apagan nada`);
    assert.match(v, es ? /emergencia/ : /emergency/, `${rel}: no nombra la emergencia`);
    assert.match(v, /`--commit`/, `${rel}: no nombra la emergencia del catálogo de producción`);
    assert.match(v, es ? /`TYCON_NEW_NAMES`\) sigue: vale sólo si la persona lo firma/ : /`TYCON_NEW_NAMES`\) is still there: it only counts if the person signs it/,
      `${rel}: no dice que TYCON_NEW_NAMES sigue siendo un escape firmado`);
  }
});

test('Firmas_LosRetiradosFueraDelCatalogo (T9) @story-8.261 @ac-9 @ac-16', () => {
  const cat = require(CATALOGO);
  const r = retirados(cat);
  assert.deepStrictEqual(r.map((x) => x.id).sort(), ['escape:TYCON_NO_DEEP_REVIEW', 'escape:TYCON_PROD_LINT', 'escape:TYCON_SAFETY_OFF']);
  // un escape retirado ya no es firma: nada lo pide, no está en la tabla de niveles ni en lo que sólo se firma en la terminal
  assert.deepStrictEqual([...cat.ONLY_IN_TERMINAL], ['emergency']);
  const guia = leer('guides/owner-signatures.md');
  const filas = guia.split('\n');
  for (const x of r) {
    assert.strictEqual(cat.isId(x.id), false, `${x.id}: sigue siendo un id del catálogo`);
    assert.ok(!cat.LEVELS.some((l) => l.id === x.id), `${x.id}: sigue en la tabla de niveles`);
    assert.ok(!cat.SIGNATURES.some((s) => s.covers.includes(x.id)), `${x.id}: una firma todavía lo cubre`);
    assert.ok(x.hacia && x.hacia.length > 20, `${x.id}: la lista de retiradas no dice qué hacía`);
    assert.ok(!filas.some((f) => f.startsWith(`| \`${x.id}\` | `)), `${x.id}: todavía tiene una fila en las tablas de la guía`);
  }
  const porQue = tramo(guia, /^`emergency` todavía no tiene una firma de hoy/, /^$/);
  assert.match(porQue, /retiradas/);
  assert.match(porQue, /approvals\.owner_only/);
  const pendiente = tramo(leer('guides/safety-guard.md'), /^`escape:TYCON_SAFETY_OFF` y `escape:TYCON_PROD_LINT` ya no son firmas del catálogo/, /^$/);
  assert.match(pendiente, /retiradas/);
  assert.match(pendiente, /approvals\.owner_only/);
  assert.match(pendiente, /emergencia/);
});

test('Docs_NingunParrafoOfreceUnEscapeRetirado (T10) @story-8.261 @ac-10', () => {
  const nombres = retirados(require(CATALOGO)).map((x) => x.nombre);
  const { hallazgos } = ofrecimientos(RAIZ, nombres);
  assert.deepStrictEqual(hallazgos, [], `párrafos que ofrecen un escape retirado:\n${hallazgos.join('\n')}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retired-docs-'));
  try {
    fs.mkdirSync(path.join(dir, 'guides'));
    fs.writeFileSync(path.join(dir, 'guides', 'juguete.md'), '# Juguete\n\nUn párrafo sin escapes.\n\nPara saltearlo, `TYCON_SAFETY_OFF=1 <cmd>`.\n');
    const r = ofrecimientos(dir, nombres, []);
    assert.strictEqual(r.hallazgos.length, 1, r.hallazgos.join('\n'));
    assert.match(r.hallazgos[0], /^guides\/juguete\.md:5: /);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RetiredDocs_SinRetiradosNoMide (T12) @story-8.261 @ac-12', () => {
  const cat = require(CATALOGO);
  const sinRetirados = { RETIRED: Object.fromEntries(Object.entries(cat.RETIRED).filter(([id]) => !id.startsWith('escape:'))) };
  assert.ok(Object.keys(sinRetirados.RETIRED).length, 'quedan retiradas que no son escapes: la prueba mira que no las cuente');
  assert.throws(() => retirados(sinRetirados), /la prueba no mide nada/);
  assert.throws(() => retirados({}), /la prueba no mide nada/);
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'retired-docs-vacia-'));
  try {
    assert.throws(() => guiasPublicadas(vacia), /la prueba no mide nada/);
    assert.throws(() => ofrecimientos(vacia, ['TYCON_SAFETY_OFF'], []), /la prueba no mide nada/);
  } finally {
    fs.rmSync(vacia, { recursive: true, force: true });
  }
});

test('Perfil_ConEscapesRetirados_SeLeeSinEllos (T13) @story-8.261 @ac-13', () => {
  const cat = require(CATALOGO);
  for (const x of retirados(cat)) {
    assert.strictEqual(cat.isId(x.id), false, `${x.id}: isId`);
    assert.strictEqual(cat.isRetired(x.id), true, `${x.id}: isRetired`);
  }
  const config = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js'));
  const tmp = [];
  const dir = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); tmp.push(d); return d; };
  const cargar = (perfil) => {
    const home = dir('retired-home-');
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    const arnes = dir('retired-arnes-');
    fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify(perfil, null, 2));
    return config.cargar({ env: {}, home, arnes });
  };
  try {
    // la lista de sólo del dueño de un perfil escrito antes, con los tres retirados entre las demás firmas
    const viejos = ['escape:TYCON_SAFETY_OFF', 'escape:TYCON_PROD_LINT', 'escape:TYCON_NO_DEEP_REVIEW'];
    const quedan = ['adversarial-skip', 'escape:TYCON_NEW_NAMES', 'escape:TYCON_TEST_GATE', 'escape:DOD_BYPASS', 'escape:no-deep-review', 'escape:dod_runtime_exempt'];
    let c = cargar({ approvals: { owner_only: [quedan[0], viejos[0], viejos[1], ...quedan.slice(1, 4), viejos[2], ...quedan.slice(4)] } });
    assert.deepStrictEqual(c.errores, [], 'owner_only con escapes retirados se lee sin errores');
    assert.deepStrictEqual(c.valores.approvals.owner_only, quedan, 'owner_only queda con las demás firmas, en su orden');
    const aviso = (c.retiradas || []).find((x) => x.clave === 'approvals.owner_only');
    assert.ok(aviso, 'el lector avisa que la lista nombra firmas retiradas');
    for (const id of viejos) assert.ok(aviso.motivo.includes(id), `el aviso nombra ${id}`);
    assert.match(aviso.motivo, /se puede sacar de la lista/);
    // sólo retirados: la lista queda escrita vacía, no se apaga la clave
    c = cargar({ approvals: { owner_only: ['escape:TYCON_SAFETY_OFF'] } });
    assert.deepStrictEqual(c.errores, []);
    assert.deepStrictEqual(c.valores.approvals.owner_only, []);
  } finally {
    for (const d of tmp) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('RetiredEscapes_ManualLinesSayRetired (T16) @story-8.261 @ac-17', () => {
  const guia = leer('guides/owner-signatures.md');
  // la lista escrita a mano de lo que no acepta el click es la de ONLY_IN_TERMINAL: ningún retirado queda ahí
  const lista = tramo(guia, /^Lo que no acepta el click ni el «aprobado»/, /^La contraseña que pide reinstalar/);
  for (const x of retirados(require(CATALOGO))) assert.ok(!lista.includes(`\`${x.id}\``), `la lista de lo que se firma en la terminal todavía nombra ${x.id}`);
  for (const id of require(CATALOGO).ONLY_IN_TERMINAL) assert.ok(lista.includes(`(\`${id}\`)`), `la lista de lo que se firma en la terminal no nombra ${id}`);
  const p = plano(guia);
  assert.match(p, /Todo se aprueba sin terminal salvo dos cosas\*\*: la salida de emergencia y el `sudo` del freno de producción/);
  assert.ok(!p.includes('salvo cuatro cosas'), 'el párrafo todavía dice «salvo cuatro cosas»');
  assert.ok(!p.includes('apagar el freno de seguridad, apagar el control de producción'), 'el párrafo todavía ofrece los dos escapes');
  assert.ok(!p.includes('Lo que hoy sólo se firma en la terminal (apagar el freno de seguridad'), 'la línea del control remoto todavía ofrece los dos escapes');
  // cada excepción encuentra su texto; una que no lo encuentra falla
  const nombres = retirados(require(CATALOGO)).map((x) => x.nombre);
  for (const e of EXCEPCIONES) assert.ok(e.motivo && e.motivo.length > 20, `${e.archivo}: la excepción no dice su motivo`);
  assert.deepStrictEqual(ofrecimientos(RAIZ, nombres).huerfanas, [], 'una excepción ya no encuentra su texto');
  const inventada = { archivo: 'guides/safety-guard.md', fragmento: 'un texto que no está en ninguna guía', motivo: 'una excepción que ya no encuentra su texto' };
  const r = ofrecimientos(RAIZ, nombres, [...EXCEPCIONES, inventada]);
  assert.strictEqual(r.huerfanas.length, 1);
  assert.match(r.huerfanas[0], /un texto que no está en ninguna guía/);
});
