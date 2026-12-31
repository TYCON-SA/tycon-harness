'use strict';
/*
 * site-config.test.js — la pestaña Configuración del sitio de la organización.
 *
 * El núcleo común (scripts/lib/org-config.js) y la pestaña (scripts/site/tabs/config.js). El servidor de prueba es el
 * del sitio con una sesión inyectada; los repos son repos git locales servidos por HTTP (lib/git-http-repo.js); las
 * APIs REST de Azure DevOps y de GitHub son servidores falsos en el proceso (lib/fake-ado-api.js, lib/fake-github-api.js).
 * Correos, repos y organizaciones inventados: nada de acá habla con la red.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
// el código de pantalla pide sus textos a la tabla del sitio: para leer su forma, con cada texto en castellano
const pantallaEnCastellano = () => { const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js')); return ORG.pantalla().replace(/T\('(pantalla\.[A-Za-z0-9]+)'(?:, \{[^}]*\})?\)/g, (x, k) => `'${t('es', k).replace(/'/g, "\\'")}'`); };
const OPS = require(path.join(ROOT, 'scripts', 'lib', 'operations-config.js'));
const TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const texto = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const ARNES_THRESHOLDS = { corridas_al_final: { direction: 'mayor_es_mejor', ok_min: 0.8, bad_max: 0.5 }, rojos: { direction: 'menor_es_mejor', ok_max: 0, bad_min: 3 } };
const SOURCES_ORG = { sources: [{ id: 'x', pattern: 'x-*.json', dir: 'x', max_age_days: 2 }], thresholds: { corridas_al_final: { direction: 'mayor_es_mejor', ok_min: 0.7, bad_max: 0.4 }, rojos: { direction: 'menor_es_mejor', ok_max: 0, bad_min: 3 } } };

// ── el núcleo común ──────────────────────────────────────────────────────────────────────────────────────────────

test('T20 NoTocaLaMaquina_NiDevuelveIdentidades @story-2.29 @ac-20 — el código de la pestaña y del núcleo no nombra la configuración de ninguna máquina', () => {
  for (const f of ['scripts/lib/org-config.js', 'scripts/site/tabs/config.js', 'scripts/lib/repo-proposal.js']) {
    const t = texto(f);
    for (const clave of ['github.token', 'azure.token', 'paths.', 'tycon-home']) assert.ok(!t.includes(clave), `${f} no nombra «${clave}»`);
    // `config.json` suelto (el de la máquina); `applied-config.json`, la marca del nocturno, es otra cosa
    assert.doesNotMatch(t, /(?<![-\w])config\.json/, `${f} no nombra config.json`);
  }
});

test('T23 Codigo_SinValoresDeUnaOrganizacion @story-2.29 @ac-22 — ni organización, proyecto, repo, correo ni inquilino de TYCON', () => {
  const marcas = [/tycon/i, /bizuit/i, /dev\.azure\.com\/[a-z]/i, /@[a-z0-9-]+\.com\.ar/i, /harness-team-(profile|operations)\b/, /TYCON-SA/];
  for (const f of ['scripts/lib/org-config.js', 'scripts/site/tabs/config.js', 'scripts/lib/repo-proposal.js']) {
    const t = texto(f);
    for (const rx of marcas) assert.ok(!rx.test(t), `${f} no trae ${rx}`);
  }
});

test('T6 Revisar_MismoLector_ProblemasConRuta @story-2.29 @ac-6 — el lector del arnés, espiado; cada problema con su ruta; uno sin campo arriba', () => {
  const llamadas = [];
  const espia = { ...OPS, parse: (t) => { llamadas.push(t); return OPS.parse(t); } };
  const seccion = ORG.SECCIONES.find((s) => s.id === 'responsables');
  assert.ok(seccion, 'hay una sección de responsables (owners y reviewers)');
  const archivo = `${JSON.stringify({ version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'] } }, null, 2)}\n`;
  const r = ORG.revisar({ seccion, texto: archivo, borrador: { owners: { default: '' }, foo: 1 }, lectores: { 'operations-config.js': espia } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(llamadas.length, 1, 'se validó con el lector del arnés, una vez');
  const rutas = r.problems.map((p) => p.path);
  assert.ok(rutas.includes('owners.default'), `owners.default con su ruta: ${rutas}`);
  assert.ok(rutas.includes('foo'), `foo con su ruta: ${rutas}`);
  assert.ok(r.problems.find((p) => p.path === 'foo').sinCampo, 'el problema sin campo en la pantalla se marca para ir arriba');
  // sin problemas: el texto resultante conserva lo que la sección no edita, byte a byte
  const ok = ORG.revisar({ seccion, texto: archivo, borrador: { owners: { default: 'otro@acme.example' } }, lectores: { 'operations-config.js': OPS } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, `${JSON.stringify({ version: 1, owners: { default: 'otro@acme.example' }, site: { maintainers: ['lead@acme.example'] } }, null, 2)}\n`);
});

test('T17 Perfil_SinVersionMinima_NoPropone @story-2.29 @ac-17 — la parte común del texto, sin la cola del clon', () => {
  const bajo = ORG.profileGateProblem(JSON.stringify({ requires: { harness: '>= 2026.10.01.1' } }));
  assert.match(bajo, /todavía no se puede proponer/);
  assert.match(bajo, new RegExp(ORG.TEAM_REPOS_SINCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(bajo, /quedó guardado en tu clon/);
  assert.strictEqual(ORG.profileGateProblem(JSON.stringify({ requires: { harness: `>= ${ORG.TEAM_REPOS_SINCE}` } })), null);
  assert.match(ORG.profileGateProblem('no es json'), /no pude leer team-layer\.json/);
  assert.ok(ORG.versionAtLeast('2026.10.13.11', ORG.TEAM_REPOS_SINCE));
});

test('T12 Umbrales_SoloFilasConocidas_ElRestoIgual @story-2.29 @ac-11 — thresholdsParse: sólo thresholds, problemas con ruta, el resto byte por byte', () => {
  const seccion = ORG.SECCIONES.find((s) => s.id === 'umbrales');
  const archivo = ORG.formatJson(SOURCES_ORG);
  const borrador = { corridas_al_final: { direction: 'mayor_es_mejor', ok_min: 0.9, bad_max: 0.4 }, rojos: SOURCES_ORG.thresholds.rojos };
  const r = ORG.revisar({ seccion, texto: archivo, borrador, lectores: {}, arnes: { thresholds: ARNES_THRESHOLDS } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  const esperado = JSON.parse(archivo); esperado.thresholds.corridas_al_final.ok_min = 0.9;
  assert.strictEqual(r.texto, ORG.formatJson(esperado), 'cambia sólo esa fila');
  const mal = ORG.revisar({ seccion, texto: archivo, borrador: { ...borrador, inventada: { direction: 'mayor_es_mejor', ok_min: 1 }, rojos: { ok_max: 0 } }, lectores: {}, arnes: { thresholds: ARNES_THRESHOLDS } });
  assert.strictEqual(mal.ok, false);
  assert.deepStrictEqual(mal.problems.map((p) => p.path).sort(), ['thresholds.inventada', 'thresholds.rojos']);
  // el lector de umbrales es un envoltorio sobre umbralValido: no hay un validador propio
  const tp = ORG.thresholdsParse(archivo, { arnes: { thresholds: ARNES_THRESHOLDS } });
  assert.strictEqual(tp.ok, true);
  assert.deepStrictEqual(Object.keys(tp.data), ['corridas_al_final', 'rojos']);
});

test('T7.35-1 Thresholds_UnderscoreComment_NotAProblem @story-7.35 @ac-5 — un comentario con un solo «_» no es una fila: ni problema ni aviso', () => {
  const conComentarios = ORG.formatJson({
    ...SOURCES_ORG,
    thresholds: { _comment: 'los umbrales del tablero', ...SOURCES_ORG.thresholds, corridas_al_final: { ...SOURCES_ORG.thresholds.corridas_al_final, _note: 'proporción' } },
  });
  const r = ORG.thresholdsParse(conComentarios, { arnes: { thresholds: ARNES_THRESHOLDS } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  assert.deepStrictEqual(r.avisos, []);
  // la clave inventada sin «_» se sigue mirando: sólo se saltean los comentarios (agregada, un problema)
  const inventada = ORG.formatJson({ ...SOURCES_ORG, thresholds: { ...SOURCES_ORG.thresholds, comment: 'x' } });
  const previas = Object.keys(SOURCES_ORG.thresholds);
  assert.deepStrictEqual(ORG.thresholdsParse(inventada, { arnes: { thresholds: ARNES_THRESHOLDS }, previas }).problems.map((p) => p.path), ['thresholds.comment']);
  // un «_» con forma de secreto no es comentario (se mira como fila); «__» lo es con cualquier valor
  const raras = ORG.formatJson({ ...SOURCES_ORG, thresholds: { ...SOURCES_ORG.thresholds, _token: 'x', __meta: { a: 1 } } });
  assert.deepStrictEqual(ORG.thresholdsParse(raras, { arnes: { thresholds: ARNES_THRESHOLDS }, previas }).problems.map((p) => p.path), ['thresholds._token']);
});

test('T7.35-2 ApplySection_KeepsUnderscoreKeys @story-7.35 @ac-6 — proponer no pierde los comentarios con «_» que el borrador no trae', () => {
  // Umbrales: el borrador reemplaza el bloque entero; los comentarios del bloque y de cada fila se conservan
  const seccion = ORG.SECCIONES.find((s) => s.id === 'umbrales');
  const archivo = ORG.formatJson({
    ...SOURCES_ORG,
    thresholds: { _comment: 'los umbrales del tablero', ...SOURCES_ORG.thresholds, corridas_al_final: { ...SOURCES_ORG.thresholds.corridas_al_final, _note: 'proporción' } },
  });
  const borrador = { corridas_al_final: { direction: 'mayor_es_mejor', ok_min: 0.9, bad_max: 0.4 }, rojos: SOURCES_ORG.thresholds.rojos };
  const r = ORG.revisar({ seccion, texto: archivo, borrador, lectores: {}, arnes: { thresholds: ARNES_THRESHOLDS } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  const th = JSON.parse(r.texto).thresholds;
  assert.strictEqual(th._comment, 'los umbrales del tablero');
  assert.strictEqual(th.corridas_al_final._note, 'proporción');
  assert.strictEqual(th.corridas_al_final.ok_min, 0.9, 'el cambio del borrador entra');
  // una sección de archivo entero: el comentario de arriba que el borrador no trae se conserva
  const entera = { id: 'x', claves: null };
  const out = ORG.aplicarSeccion({ _lea_esto_primero: 'nota', __doc: 'doc', version: 1 }, entera, { version: 2 });
  assert.deepStrictEqual(out, { version: 2, _lea_esto_primero: 'nota', __doc: 'doc' });
});

test('T28 Umbrales_FormatoAjenoYClaveRetirada @story-2.29 @ac-11 — tabs: sólo lectura con el motivo; clave que el arnés ya no trae: aviso sin bloquear', () => {
  const conTabs = `${JSON.stringify(SOURCES_ORG, null, '\t')}\n`;
  const r = ORG.thresholdsParse(conTabs, { arnes: { thresholds: ARNES_THRESHOLDS } });
  assert.strictEqual(r.ok, false);
  assert.match(r.problems[0].message, /no está en el formato que escribe el arnés/);
  assert.strictEqual(r.soloLectura, true);
  const vieja = ORG.formatJson({ ...SOURCES_ORG, thresholds: { ...SOURCES_ORG.thresholds, vieja: { direction: 'menor_es_mejor', ok_max: 1, bad_min: 2 } } });
  const v = ORG.thresholdsParse(vieja, { arnes: { thresholds: ARNES_THRESHOLDS } });
  assert.strictEqual(v.ok, true, JSON.stringify(v.problems));
  assert.deepStrictEqual(v.avisos.map((a) => a.path), ['thresholds.vieja']);
  assert.match(v.avisos[0].message, /el arnés ya no usa esta clave/);
});

test('T14 Versiones_AlDiaAtrasadaSinNoticiasNoMedido @story-2.29 @ac-13 — contra la versión de la imagen, sin red; el día de la carpeta con fecha', () => {
  const espejo = tmp('site-config-espejo-');
  const pon = (maq, carpeta, doc) => { const d = path.join(espejo, maq, 'registros', carpeta || ''); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'place.json'), JSON.stringify(doc)); };
  pon('maq-a', 'v20261015T100000000Z', { install: { version: '2026.10.15.48' } });
  pon('maq-b', 'v20261014T100000000Z', { install: { version: '2026.10.10.1' } });
  pon('maq-c', 'v20260930T100000000Z', { install: { version: '2026.10.15.48' } });
  pon('maq-d', 'v20261015T100000000Z', { install: {} });
  pon('maq-e', '', { install: { version: '2026.10.16.1' } });
  const ahora = Date.parse('2026-10-16T12:00:00Z');
  const filas = ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.15.48', ahora });
  const por = Object.fromEntries(filas.map((f) => [f.maquina, f]));
  assert.strictEqual(por['maq-a'].estado, 'al_dia');
  assert.strictEqual(por['maq-a'].dia, '2026-10-15');
  assert.strictEqual(por['maq-b'].estado, 'atrasada');
  assert.match(por['maq-b'].texto, /si el sitio mismo no está al día, puede haber una más nueva/);
  assert.strictEqual(por['maq-c'].estado, 'sin_noticias');
  assert.match(por['maq-c'].texto, /sin noticias desde 2026-09-30/);
  assert.strictEqual(por['maq-d'].estado, 'no_medido');
  assert.match(por['maq-d'].texto, /no declara/);
  assert.strictEqual(por['maq-e'].estado, 'al_dia', 'sin carpeta con fecha y sin «day»: el día sale de la fecha del archivo');
  assert.strictEqual(por['maq-e'].dia, new Date(fs.statSync(path.join(espejo, 'maq-e', 'registros', 'place.json')).mtimeMs).toISOString().slice(0, 10));
  // la imagen sin versión: todas «no medido»
  const sin = ORG.versionesDeMaquinas({ espejo, versionImagen: null, ahora });
  assert.ok(sin.every((f) => f.estado === 'no_medido' && /la imagen no declara su versión/.test(f.texto)));
});

test('Versiones_DiaDelPlaceSuelto_YUniones — el place.json suelto da su día (o la fecha del archivo), «sin noticias» funciona con él, y una carpeta vieja unida no se repite', () => {
  // 🔴 rojo: con registros/place.json suelto (la forma que deja el buzón hoy) todas las máquinas salen «sin fecha», y
  //    las carpetas viejas unidas a su carpeta nueva aparecen dos veces.
  const espejo = tmp('site-config-espejo-suelto-');
  const pon = (maq, doc, mtime) => { const d = path.join(espejo, maq, 'registros'); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, 'place.json'); fs.writeFileSync(f, JSON.stringify(doc)); if (mtime) fs.utimesSync(f, new Date(mtime), new Date(mtime)); };
  pon('nueva-1a2b3c4d', { day: '2026-10-21', install: { version: '2026.10.21.57' } });
  pon('vieja', { day: '2026-10-15', install: { version: '2026.10.15.41' } });
  pon('sin-day', { install: { version: '2026.10.21.57' } }, '2026-10-20T10:00:00Z');
  pon('dormida', { day: '2026-09-01', install: { version: '2026.10.21.57' } });
  pon('day-roto', { day: '2026-13-45', install: { version: '2026.10.21.57' } }, '2026-10-19T10:00:00Z');
  pon('day-futuro', { day: '2027-01-01', install: { version: '2026.10.21.57' } }, '2026-10-18T10:00:00Z');
  pon('vieja-dormida-por-mtime', { install: { version: '2026.10.21.57' } }, '2026-09-01T10:00:00Z');
  fs.writeFileSync(path.join(espejo, '.carpetas-de-maquina.json'), JSON.stringify({ schema: 1, carpetas: { vieja: { estado: 'unida', nueva: 'nueva-1a2b3c4d', declarantes: 1, desde: '2026-10-16' }, otra: { estado: 'compartida' } }, regeneradas: {}, no_leidas: [] }));
  const ahora = Date.parse('2026-10-22T12:00:00Z');
  const filas = ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.21.57', ahora });
  const por = Object.fromEntries(filas.map((f) => [f.maquina, f]));
  assert.ok(!por.vieja, 'la carpeta vieja unida no es otra fila');
  assert.deepStrictEqual([por['nueva-1a2b3c4d'].dia, por['nueva-1a2b3c4d'].estado], ['2026-10-21', 'al_dia'], 'el «day» del place.json');
  assert.strictEqual(por['sin-day'].dia, '2026-10-20', 'sin «day»: la fecha del archivo');
  assert.strictEqual(por['day-roto'].dia, '2026-10-19', 'un «day» que no es una fecha real: la fecha del archivo');
  assert.strictEqual(por['day-futuro'].dia, '2026-10-18', 'un «day» a futuro no se cree: la fecha del archivo');
  assert.deepStrictEqual([por.dormida.estado, por.dormida.texto], ['sin_noticias', 'sin noticias desde 2026-09-01']);
  assert.strictEqual(por['vieja-dormida-por-mtime'].estado, 'sin_noticias', '«sin noticias» también con la fecha del archivo');
  // los bordes del «day»: mañana se cree, pasado mañana no; un «day» que no es texto, tampoco
  pon('day-manana', { day: '2026-10-23', install: { version: '2026.10.21.57' } }, '2026-10-17T10:00:00Z');
  pon('day-pasado', { day: '2026-10-24', install: { version: '2026.10.21.57' } }, '2026-10-17T10:00:00Z');
  pon('day-numero', { day: 20261020, install: { version: '2026.10.21.57' } }, '2026-10-16T10:00:00Z');
  // una unión cuya carpeta nueva no está en el espejo no esconde a la vieja
  pon('huerfana', { day: '2026-10-21', install: { version: '2026.10.21.57' } });
  fs.writeFileSync(path.join(espejo, '.carpetas-de-maquina.json'), JSON.stringify({ schema: 1, carpetas: { vieja: { estado: 'unida', nueva: 'nueva-1a2b3c4d' }, huerfana: { estado: 'unida', nueva: 'no-esta-12345678' } } }));
  const bordes = Object.fromEntries(ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.21.57', ahora }).map((f) => [f.maquina, f]));
  assert.deepStrictEqual([bordes['day-manana'].dia, bordes['day-pasado'].dia, bordes['day-numero'].dia], ['2026-10-23', '2026-10-17', '2026-10-16']);
  assert.ok(bordes.huerfana && !bordes.vieja, 'la unida sin su nueva sigue; la unida con su nueva, no');
  // la fecha del archivo se dice como tal; la que declara la máquina, no
  assert.deepStrictEqual([bordes['sin-day'].diaTexto, bordes['nueva-1a2b3c4d'].diaTexto], ['2026-10-20 (según el archivo)', '2026-10-21']);
  // una nueva que existe pero no da fila (sin place.json) no esconde a la vieja
  fs.mkdirSync(path.join(espejo, 'nueva-sin-place-1234abcd', 'registros'), { recursive: true });
  pon('vieja-2', { day: '2026-10-21', install: { version: '2026.10.21.57' } });
  fs.writeFileSync(path.join(espejo, '.carpetas-de-maquina.json'), JSON.stringify({ schema: 1, carpetas: { 'vieja-2': { estado: 'unida', nueva: 'nueva-sin-place-1234abcd' } } }));
  assert.ok(ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.21.57', ahora }).some((f) => f.maquina === 'vieja-2'));
  // un place.json que es un enlace no se sigue (lo que se lee queda dentro del espejo)
  const afuera = path.join(tmp('site-config-afuera-'), 'place.json'); fs.writeFileSync(afuera, JSON.stringify({ day: '2026-10-21', install: { version: '9999.1.1.1' } }));
  fs.mkdirSync(path.join(espejo, 'enlace', 'registros'), { recursive: true }); fs.symlinkSync(afuera, path.join(espejo, 'enlace', 'registros', 'place.json'));
  assert.ok(!ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.21.57', ahora }).some((f) => f.maquina === 'enlace'), 'el enlace no da fila');
  // sin el archivo de uniones (o ilegible), cada carpeta es una fila: no se pierde ninguna
  fs.writeFileSync(path.join(espejo, '.carpetas-de-maquina.json'), '{ roto');
  assert.ok(ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.21.57', ahora }).some((f) => f.maquina === 'vieja'));
});

test('T31 Paridad_PorProducto_FaltaTieneDeclaradoVencido @story-2.29 @ac-25 — por producto, lo que le falta, lo declarado y lo vencido', () => {
  const lista = { grupos: { web: { repos: [{ ruta: 'a/front', producto: 'A' }, { ruta: 'b/front', producto: 'B' }] }, api: { repos: [{ ruta: 'a/back', producto: 'A' }] } }, rasgos: [{ id: 'escaneo' }], diferencias_declaradas: [{ grupo: 'web', rasgo: 'firma', motivo: 'no aplica a B', fecha: '2026-10-01', revision: '2027-01-01' }, { grupo: 'web', rasgo: 'cache', motivo: 'viejo', fecha: '2026-01-01', revision: '2026-02-01' }] };
  const resultado = { estado: 'medido', fecha: '2026-10-16', divergencias: [{ grupo: 'web', rasgo: 'escaneo', que: 'el paso de escaneo', tienen: ['a/front'], no_tienen: ['b/front'] }], declaradas: [{ grupo: 'web', rasgo: 'firma', revision: '2027-01-01' }], vencidas: [{ grupo: 'web', rasgo: 'cache', revision: '2026-02-01' }], por_ruta: [] };
  const v = ORG.paridadPorProducto({ lista, resultado, hoy: '2026-10-16' });
  assert.strictEqual(v.estado, 'medido');
  const b = v.productos.find((p) => p.producto === 'B');
  assert.deepStrictEqual(b.grupos, ['web']);
  assert.deepStrictEqual(b.faltan.map((x) => x.que), ['el paso de escaneo']);
  const a = v.productos.find((p) => p.producto === 'A');
  assert.deepStrictEqual(a.grupos.sort(), ['api', 'web']);
  assert.deepStrictEqual(a.tiene.map((x) => x.rasgo), ['escaneo'], 'A tiene lo que a la mayoría le falta');
  assert.deepStrictEqual(a.declaradas.map((x) => `${x.rasgo}:${x.revision}`), ['firma:2027-01-01']);
  assert.deepStrictEqual(a.vencidas.map((x) => x.rasgo), ['cache']);
  assert.ok(v.definicion.rasgos.length === 1 && Object.keys(v.definicion.grupos).length === 2, 'la definición se muestra, no se edita');
});

test('T33 Paridad_Renovar_SoloEsaEntrada_ConReglas @story-2.29 @ac-26 — revision, motivo y fecha de hoy; el resto byte a byte; las tres reglas', () => {
  const lista = { grupos: {}, rasgos: [], diferencias_declaradas: [{ grupo: 'web', rasgo: 'firma', motivo: 'no aplica', fecha: '2026-10-01', revision: '2026-12-01' }, { grupo: 'web', rasgo: 'cache', motivo: 'viejo', fecha: '2026-01-01', revision: '2026-02-01' }] };
  const archivo = ORG.formatJson(lista);
  const { leerDeclaradas } = require(path.join(ROOT, 'scripts', 'ci', 'check-product-parity.js'));
  const seccion = ORG.SECCIONES.find((s) => s.id === 'paridad');
  const ok = ORG.revisar({ seccion, texto: archivo, borrador: { accion: 'renew', grupo: 'web', rasgo: 'firma', revision: '2027-04-16', motivo: 'sigue sin aplicar' }, lectores: { 'check-product-parity.js': { leerDeclaradas } }, hoy: '2026-10-16' });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  const esperado = JSON.parse(archivo); esperado.diferencias_declaradas[0] = { grupo: 'web', rasgo: 'firma', motivo: 'sigue sin aplicar', fecha: '2026-10-16', revision: '2027-04-16' };
  assert.strictEqual(ok.texto, ORG.formatJson(esperado));
  for (const [borrador, rx] of [[{ revision: '2026-10-15', motivo: 'x' }, /posterior a hoy/], [{ revision: '2028-10-17', motivo: 'x' }, /como mucho a un año/], [{ revision: '2027-01-01', motivo: '  ' }, /motivo/]]) {
    const r = ORG.revisar({ seccion, texto: archivo, borrador: { accion: 'renew', grupo: 'web', rasgo: 'firma', ...borrador }, lectores: { 'check-product-parity.js': { leerDeclaradas } }, hoy: '2026-10-16' });
    assert.strictEqual(r.ok, false);
    assert.ok(r.problems.some((p) => rx.test(p.message)), `${rx}: ${JSON.stringify(r.problems)}`);
  }
  // la validación es la del control: una entrada sin un campo la rechaza la lectura exportada
  const rota = ORG.formatJson({ ...lista, diferencias_declaradas: [lista.diferencias_declaradas[0], { grupo: 'web', rasgo: 'cache', motivo: 'x', revision: '2027-01-01' }] });
  const r2 = ORG.revisar({ seccion, texto: rota, borrador: { accion: 'renew', grupo: 'web', rasgo: 'firma', revision: '2027-01-01', motivo: 'x' }, lectores: { 'check-product-parity.js': { leerDeclaradas } }, hoy: '2026-10-16' });
  assert.strictEqual(r2.ok, false);
  assert.ok(r2.problems.some((p) => /fecha/.test(p.message)), JSON.stringify(r2.problems));
});

test('T34b Paridad_VariosGrupos_DeUnaVez — la misma diferencia en dos grupos se renueva y se cierra junta; un grupo que no la tiene frena', () => {
  const mismo = (grupo) => ({ grupo, rasgo: 'etiqueta', motivo: 'falta el pedido', fecha: '2026-09-15', revision: '2026-12-15' });
  const lista = { grupos: {}, rasgos: [], diferencias_declaradas: [mismo('backend'), { grupo: 'web', rasgo: 'cache', motivo: 'b', fecha: '2026-10-01', revision: '2026-12-01' }, mismo('frontend')] };
  const archivo = ORG.formatJson(lista);
  const { leerDeclaradas } = require(path.join(ROOT, 'scripts', 'ci', 'check-product-parity.js'));
  const seccion = ORG.SECCIONES.find((s) => s.id === 'paridad');
  const lectores = { 'check-product-parity.js': { leerDeclaradas } };
  const ren = ORG.revisar({ seccion, texto: archivo, borrador: { accion: 'renew', grupos: ['backend', 'frontend'], rasgo: 'etiqueta', revision: '2027-03-01', motivo: 'sigue faltando' }, lectores, hoy: '2026-10-16' });
  assert.strictEqual(ren.ok, true, JSON.stringify(ren.problems));
  const nuevo = (grupo) => ({ ...mismo(grupo), motivo: 'sigue faltando', fecha: '2026-10-16', revision: '2027-03-01' });
  assert.strictEqual(ren.texto, ORG.formatJson({ ...lista, diferencias_declaradas: [nuevo('backend'), lista.diferencias_declaradas[1], nuevo('frontend')] }));
  const cer = ORG.revisar({ seccion, texto: archivo, borrador: { accion: 'close', grupos: ['backend', 'frontend'], rasgo: 'etiqueta' }, lectores, hoy: '2026-10-16' });
  assert.strictEqual(cer.ok, true, JSON.stringify(cer.problems));
  assert.strictEqual(cer.texto, ORG.formatJson({ ...lista, diferencias_declaradas: [lista.diferencias_declaradas[1]] }));
  const falta = ORG.revisar({ seccion, texto: archivo, borrador: { accion: 'close', grupos: ['backend', 'web'], rasgo: 'etiqueta' }, lectores, hoy: '2026-10-16' });
  assert.strictEqual(falta.ok, false);
  assert.match(falta.problems[0].message, /no hay una diferencia declarada web\/etiqueta/);
});

test('T34 Paridad_Cerrar_QuitaSoloEsaEntrada_YAvisa @story-2.29 @ac-26', () => {
  const lista = { grupos: {}, rasgos: [], diferencias_declaradas: [{ grupo: 'web', rasgo: 'firma', motivo: 'a', fecha: '2026-10-01', revision: '2026-12-01' }, { grupo: 'web', rasgo: 'cache', motivo: 'b', fecha: '2026-10-01', revision: '2026-12-01' }] };
  const archivo = ORG.formatJson(lista);
  const { leerDeclaradas } = require(path.join(ROOT, 'scripts', 'ci', 'check-product-parity.js'));
  const seccion = ORG.SECCIONES.find((s) => s.id === 'paridad');
  const r = ORG.revisar({ seccion, texto: archivo, borrador: { accion: 'close', grupo: 'web', rasgo: 'firma' }, lectores: { 'check-product-parity.js': { leerDeclaradas } }, hoy: '2026-10-16' });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  assert.strictEqual(r.texto, ORG.formatJson({ ...lista, diferencias_declaradas: [lista.diferencias_declaradas[1]] }));
  assert.match(r.aviso, /vuelve (a aparecer )?como divergencia la noche siguiente/);
});

test('T22 Propuesta_ConservaLoQueNoSeEdito @story-2.29 @ac-23 — se cambia sólo owners.default; el archivo propuesto difiere sólo en esa línea', () => {
  const doc = { __doc: 'un comentario', version: 1, owners: { default: 'lead@acme.example', by_project: { P: 'p@acme.example' } }, reviewers: { watcher: ['w@acme.example'] }, site: { maintainers: ['lead@acme.example'], refresh_minutes: 20 }, people: { machines: { 'maq-a': { person: 'a@acme.example', reported_sha256: null, confirmed_by: 'lead@acme.example', confirmed_on: '2026-10-01' } } } };
  const archivo = ORG.formatJson(doc);
  const seccion = ORG.SECCIONES.find((s) => s.id === 'responsables');
  const r = ORG.revisar({ seccion, texto: archivo, borrador: { owners: { ...doc.owners, default: 'otro@acme.example' }, reviewers: doc.reviewers }, lectores: { 'operations-config.js': OPS } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  const a = archivo.split('\n'); const b = r.texto.split('\n');
  assert.strictEqual(a.length, b.length);
  const distintas = a.map((l, i) => (l === b[i] ? null : i)).filter((i) => i !== null);
  assert.strictEqual(distintas.length, 1, `una sola línea distinta: ${distintas}`);
  assert.match(b[distintas[0]], /otro@acme\.example/);
});

// el código de pantalla: un solo archivo, sin nada de afuera ni de la máquina
test('T4a Pantalla_EsUnArchivo_SinFetchAfuera @story-2.29 @ac-4', () => {
  const js = ORG.pantalla();
  assert.ok(js.length > 2000);
  assert.ok(!/https?:\/\//.test(js), 'nada de afuera');
  assert.ok(/X-Site-Token/i.test(js), 'manda el token de doble envío');
  assert.ok(!/innerHTML/.test(js), 'los textos van con textContent');
});

module.exports = { ARNES_THRESHOLDS, SOURCES_ORG, tmp };

// ── la pestaña en el sitio ────────────────────────────────────────────────────────────────────────────
const { spawnSync } = require('child_process');
const H = require('./lib/site-harness.js');
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const { validarConfiguracion } = require(path.join(H.SITE, 'server.js'));
const TAB = () => require(path.join(H.SITE, 'tabs', 'config.js'));
const LEAD = 'lead@acme.example';
const DEV = 'dev.a@acme.example';
const sha = (c) => crypto.createHash('sha256').update(c.trim().toLowerCase()).digest('hex');
const HOY = '2026-10-16';
const AHORA = Date.parse(`${HOY}T12:00:00Z`);

function g(dir, ...a) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@acme.example', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@acme.example', GIT_AUTHOR_DATE: '2026-10-16T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-16T12:00:00Z' } });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
/** Un clon de juguete con estos archivos (objetos → JSON del arnés; texto tal cual; null no se escribe). */
function clon(archivos) {
  const d = tmp('site-config-clon-');
  g(d, 'init', '-q', '-b', 'main');
  for (const [rel, c] of Object.entries(archivos)) {
    if (c === null) continue;
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), typeof c === 'string' ? c : ORG.formatJson(c));
  }
  g(d, 'add', '-A'); g(d, 'commit', '-q', '--allow-empty', '-m', 'base');
  return d;
}
const opsBase = (extra = {}) => ({ version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, ...extra });

/** Las fuentes del sitio, de mentira, con los clones y el espejo que la pestaña lee. */
function fuentesCon({ ops, perfil = null, config, informados = null, repos = null, espejo = null, estado = {}, indice = null, escritura = null, modelo = {}, escrito = false }) {
  const f = H.fuentesFijas({ config: config || opsBase(), modelo, personas: { informados, repos }, escrito });
  const base = f.estado;
  f.estado = () => ({ ...base(), ...estado });
  // con la copia de operaciones: la carpeta de la foto con su índice, y el clon de escritura aparte
  f.clones = () => ({ operaciones: ops ? (indice ? { dir: ops, indice } : { dir: ops }) : null, perfil: perfil ? { dir: perfil } : null });
  if (escritura) f.clonDeEscritura = escritura;
  f.dirBuzon = espejo || tmp('site-config-buzon-');
  f.exclusivo = (fn) => fn();
  return f;
}

/** El sitio con la pestaña; `entrar(correo)` da la cookie de una sesión real del emisor local. */
async function conPestana({ fuentes, env = {}, opciones = {} }, fn) {
  let emisor = null;
  let h = null;
  try {
    emisor = await arrancarEmisor();
    const envSitio = H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, ...env });
    const cfg = validarConfiguracion(envSitio).cfg;
    const rutasExtra = TAB().crearRutas({ cfg, fuentes, versionImagen: '2026.10.15.48', ahora: () => AHORA, ...opciones });
    h = await H.arrancarSitio({ env: envSitio, fuentes, rutasExtra });
    const entrar = async (email) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion;
    const token = async (cookie) => { const p = await h.pedir('/configuracion', { cookie }); const m = /<meta name="site-token" content="([^"]+)">/.exec(p.texto); return m ? m[1] : null; };
    const escribir = (ruta, cookie, tok, cuerpo, headers = {}) => h.pedir(ruta, { method: 'POST', cookie, body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), headers: { origin: 'http://127.0.0.1', 'content-type': 'application/json', 'x-site-token': tok, ...headers } });
    await fn({ h, entrar, token, escribir, cfg });
  } finally { await cerrarTodos(h, emisor); }
}
const RUTAS = [['GET', '/configuracion'], ['GET', '/static/config.js'], ['GET', '/api/config'], ['POST', '/api/config/revisar'], ['POST', '/api/config/stages'], ['POST', '/api/config/pipelines'], ['POST', '/api/config/pasos'], ['POST', '/api/config/tipos-de-pedido'], ['POST', '/api/config/campos-de-pedido'], ['POST', '/api/config/proponer'], ['GET', '/api/config/propuesta']];

test('T1 Dev_403EnTodasLasRutas_SinDatos @story-2.29 @ac-1', async () => {
  const ops = clon({ 'operations.json': opsBase({ owners: { default: 'marcador-owner@acme.example' } }) });
  const fuentes = fuentesCon({ ops, config: opsBase({ people: { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } }) });
  await conPestana({ fuentes }, async ({ h, entrar }) => {
    const dev = await entrar(DEV);
    for (const [method, ruta] of RUTAS) {
      const r = await h.pedir(ruta, { method, cookie: dev, body: method === 'POST' ? '{}' : undefined, headers: method === 'POST' ? { 'content-type': 'application/json', origin: 'http://127.0.0.1' } : {} });
      assert.strictEqual(r.status, 403, `${method} ${ruta}`);
      assert.ok(!r.texto.includes('marcador-owner'), `${ruta} sin un dato de la configuración`);
    }
    assert.strictEqual((await h.pedir('/api/config/descargar', { cookie: dev })).status, 404, 'no hay ruta de descarga');
    // la pestaña no aparece en el menú del dev, y sí en el del mantenedor
    assert.doesNotMatch((await h.pedir('/', { cookie: dev })).texto, /href="\/configuracion"/);
    assert.match((await h.pedir('/', { cookie: await entrar(LEAD) })).texto, /href="\/configuracion"/);
  });
});

test('T2 SinSesion_ComoLa2_23 @story-2.29 @ac-2', async () => {
  const fuentes = fuentesCon({ ops: clon({ 'operations.json': opsBase() }) });
  await conPestana({ fuentes }, async ({ h }) => {
    for (const [method, ruta] of RUTAS) {
      const r = await h.pedir(ruta, { method, body: method === 'POST' ? '{}' : undefined, headers: method === 'POST' ? { 'content-type': 'application/json' } : {} });
      if (ruta.startsWith('/api/')) assert.strictEqual(r.status, 401, `${ruta}: 401 sin cuerpo`);
      else assert.strictEqual(r.status, 302, `${ruta}: al inicio de sesión`);
      assert.ok(!r.texto.includes(LEAD));
    }
  });
});

test('T3 Escritura_SinOrigenSinTokenNoJsonGrande_NadaCreado @story-2.29 @ac-3', async () => {
  const fuentes = fuentesCon({ ops: clon({ 'operations.json': opsBase() }) });
  const llamadas = [];
  const fetchEspia = async (...a) => { llamadas.push(a); throw new Error('no debería salir a la red'); };
  await conPestana({ fuentes, opciones: { fetch: fetchEspia } }, async ({ h, entrar, token }) => {
    const lead = await entrar(LEAD);
    const tok = await token(lead);
    assert.match(tok || '', /^[A-Za-z0-9_-]{40,}$/, 'el token de la sesión llega en la página');
    const otro = await token(await entrar(LEAD));
    assert.notStrictEqual(tok, otro, 'cada sesión, su token');
    const cuerpo = JSON.stringify({ seccion: 'responsables', borrador: { owners: { default: LEAD } } });
    const casos = [
      [{ 'content-type': 'application/json', 'x-site-token': tok }, cuerpo, 403, /falta el origen de la solicitud/],
      [{ origin: 'https://otro.example', 'content-type': 'application/json', 'x-site-token': tok }, cuerpo, 403, /la solicitud viene de otro origen/],
      [{ origin: 'http://127.0.0.1', 'content-type': 'application/json' }, cuerpo, 403, /falta el token del sitio/],
      [{ origin: 'http://127.0.0.1', 'content-type': 'application/json', 'x-site-token': otro }, cuerpo, 403, /el token no es el de tu sesión/],
      [{ origin: 'http://127.0.0.1', 'content-type': 'text/plain', 'x-site-token': tok }, cuerpo, 415, null],
      [{ origin: 'http://127.0.0.1', 'content-type': 'application/json', 'x-site-token': tok }, JSON.stringify({ x: 'a'.repeat(257 * 1024) }), 400, null],
    ];
    for (const ruta of ['/api/config/revisar', '/api/config/proponer']) {
      for (const [headers, body, status, rx] of casos) {
        const r = await h.pedir(ruta, { method: 'POST', cookie: lead, headers, body });
        assert.strictEqual(r.status, status, `${ruta} ${JSON.stringify(headers)}`);
        if (rx) assert.match(r.texto, rx);
      }
    }
    assert.strictEqual(llamadas.length, 0, 'cero llamadas a una API en los seis casos');
    const pasa = await h.pedir('/api/config/revisar', { method: 'POST', cookie: lead, headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-site-token': tok }, body: cuerpo });
    assert.strictEqual(pasa.status, 200, pasa.texto);
    assert.strictEqual(pasa.json.ok, true);
  });
});

/** Un lector de operations.json que conoce las claves que la pestaña usa (las pruebas lo inyectan: cada versión del arnés trae el suyo). */
const OPS_FUTURO = { ...OPS, KEYS: [...OPS.KEYS, 'deployments', 'notify'], parse: (t) => { const d = JSON.parse(t); const { deployments, notify, ...resto } = d; const r = OPS.parse(JSON.stringify(resto)); return r.ok ? { ...r, data: d } : r; } };

test('T4 Secciones_OchoEditablesYDosDeLectura_CanalSinSecretos_SinScriptEnLinea @story-2.29 @ac-4 @ac-12', async () => {
  const ops = clon({ 'operations.json': opsBase(), 'scripts/nightly/dashboard/sources.json': SOURCES_ORG, '.dashboard/applied-config.json': { files: { 'scripts/nightly/dashboard/sources.json': 'x' } }, 'scripts/ci/product-parity.json': { grupos: {}, rasgos: [], diferencias_declaradas: [] } });
  const perfil = clon({ 'team-repos.json': { version: 1 }, 'team-layer.json': { requires: { harness: `>= ${ORG.TEAM_REPOS_SINCE}` } } });
  const fuentes = fuentesCon({ ops, perfil });
  // el lector de hoy ya sabe `notify`; el «todavía no sabe leer» se prueba con un lector sin la clave
  const OPS_VIEJO = { ...OPS, KEYS: OPS.KEYS.filter((k) => k !== 'notify') };
  for (const [lectores, canalEdita] of [[{ 'operations-config.js': OPS_VIEJO }, false], [{}, true], [{ 'operations-config.js': OPS_FUTURO }, true]]) {
    await conPestana({ fuentes, env: { SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: 't' }, opciones: { lectores } }, async ({ h, entrar }) => {
      const lead = await entrar(LEAD);
      const r = (await h.pedir('/api/config', { cookie: lead })).json;
      assert.strictEqual(r.ok, true);
      assert.deepStrictEqual(r.secciones.map((s) => s.id), ORG.SECCIONES.map((s) => s.id), 'las ocho secciones');
      const canal = r.secciones.find((s) => s.id === 'canal');
      if (canalEdita) assert.notStrictEqual(canal.estado, 'no_reader');
      else { assert.strictEqual(canal.estado, 'no_reader'); assert.match(canal.motivo, /todavía no sabe leer/); }
      assert.ok(Array.isArray(r.productos) && Array.isArray(r.versiones), 'Productos y Versiones, de sólo lectura');
      const texto = JSON.stringify(r);
      for (const x of ['SITE_OPERATIONS_TOKEN', 'tok-de-prueba', 'webhook', 'chat_id']) assert.ok(!texto.includes(x), `sin ${x}`);
      const pagina = await h.pedir('/configuracion', { cookie: lead });
      assert.strictEqual(pagina.status, 200);
      assert.doesNotMatch(pagina.texto, /<script(?![^>]*\bsrc=)[^>]*>/, 'ningún <script> en línea');
      assert.match(pagina.texto, /<script src="\/static\/config\.js\?l=es" defer><\/script>/);
      const js = await h.pedir('/static/config.js', { cookie: lead });
      assert.strictEqual(js.status, 200);
      assert.match(js.headers['content-type'], /javascript/);
      assert.match(js.headers['content-security-policy'], /script-src 'self'/);
      assert.strictEqual(js.headers['x-content-type-options'], 'nosniff');
      assert.strictEqual(js.texto, ORG.pantalla());
    });
  }
});

test('T5 Lectura_DelClonDelSitio_PerfilSinConfigurar_ArchivoAusenteOIlegible @story-2.29 @ac-5', async () => {
  const ops = clon({ 'scripts/nightly/dashboard/sources.json': SOURCES_ORG });
  await conPestana({ fuentes: fuentesCon({ ops, perfil: null }) }, async ({ h, entrar, cfg }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    const por = Object.fromEntries(r.secciones.map((s) => [s.id, s]));
    assert.strictEqual(por.responsables.estado, 'nuevo', 'operations.json ausente: se crea con el pedido');
    assert.strictEqual(por.repos.estado, 'no_configurado');
    // dice qué falta, no sólo «sin configurar»: el repo del perfil, y con qué variables se pone
    assert.strictEqual(por.repos.falta, 'el repo del perfil');
    assert.match(por.repos.motivo, /^falta el repo del perfil: .*SITE_PROFILE_REPO y SITE_PROFILE_TOKEN/);
    assert.ok(!cfg.profileRepo);
    // y la lista de secciones de la pantalla lo muestra así
    const pantalla = await correrPantalla(() => Promise.resolve({ status: 200, json: () => Promise.resolve(r) }));
    assert.match(pantalla, /falta el repo del perfil/);
  });
  // un archivo que está y no se puede leer (una carpeta con su nombre): el motivo, sin edición
  const ops2 = clon({ 'operations.json/x': 'y' });
  await conPestana({ fuentes: fuentesCon({ ops: ops2 }) }, async ({ h, entrar }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    const s = r.secciones.find((x) => x.id === 'responsables');
    assert.strictEqual(s.estado, 'ilegible');
    assert.match(s.motivo, /no se pudo leer/);
  });
  // todas las rutas de la pestaña registradas como sólo-mantenedor
  const rutas = TAB().crearRutas({ cfg: validarConfiguracion(H.envBase()).cfg, fuentes: fuentesCon({ ops }) });
  assert.ok(rutas.length >= 6 && rutas.every((x) => x.needs.length === 1 && x.needs[0] === 'maintainer'));
});

test('T5b Paquetes_YRevisores_TambienDelPerfil — los paquetes y los revisores del clon del perfil se suman a los del árbol', async () => {
  // la capa del equipo trae sus paquetes y sus revisores en el repo del perfil: la pestaña los lista junto a los del
  // árbol, sin repetir, y un paquete activado en packs.default que trae el perfil sale activo
  const ops = clon({ 'scripts/nightly/dashboard/sources.json': SOURCES_ORG });
  const perfil = clon({
    'team-profile.json': { version: 1, packs: { default: ['acme-pack'] } },
    'packs/acme-pack/pack.json': { reviewers: [{ agent: 'acme-pack-reviewer' }] },
    'agents/acme-team-reviewer.md': '---\nname: acme-team-reviewer\nmodel: opus\n---\n# un revisor del equipo\n',
  });
  await conPestana({ fuentes: fuentesCon({ ops, perfil }), env: { SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: ['tok', 'perfil'].join('-') } }, async ({ h, entrar }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    const por = Object.fromEntries(r.secciones.map((s) => [s.id, s]));
    assert.ok(por.paquetes.extras.instalados.includes('acme-pack'), `instalados: ${JSON.stringify(por.paquetes.extras)}`);
    assert.deepStrictEqual(por.paquetes.extras.activos, ['acme-pack']);
    assert.strictEqual(new Set(por.paquetes.extras.instalados).size, por.paquetes.extras.instalados.length, 'sin repetir');
    const revisores = por.modelos.extras.revisores;
    assert.ok(revisores.includes('acme-team-reviewer'), 'el revisor del perfil');
    assert.ok(revisores.includes('acme-pack-reviewer'), 'el revisor del paquete del perfil');
    assert.deepStrictEqual(revisores, [...revisores].sort(), 'ordenados');
    // agrupados para la lista de «Cada revisor»: los del arnés primero, después cada paquete; cada uno con su modelo de fábrica
    const grupos = por.modelos.extras.porPaquete;
    assert.strictEqual(grupos[0].paquete, null, 'primero, los del arnés');
    assert.ok(!grupos[0].propios && !grupos[0].revisores.some((x) => x.id === 'acme-team-reviewer'), 'el del perfil no va con los del arnés');
    const propios = grupos.find((g) => g.propios);
    assert.deepStrictEqual(grupos.find((g) => g.paquete === 'acme-pack').revisores, [{ id: 'acme-pack-reviewer', fabrica: null }], 'el del paquete, en su grupo');
    assert.deepStrictEqual(propios.revisores, [{ id: 'acme-team-reviewer', fabrica: 'opus' }], 'los propios de la organización, aparte, con el model: de su archivo');
    assert.ok(!grupos[0].revisores.some((x) => x.id === 'acme-pack-reviewer'), 'sin repetir entre grupos');
  });
});

test('T7 Productos_DeDependenciasSoloLectura_DeDeploymentsEditables @story-2.29 @ac-7', async () => {
  const ops = clon({ 'operations.json': opsBase({ deployments: { provider: 'azure', products: { 'Prod A': { staging: [{ pipeline: 'Proy/Front', stages: ['Deploy'] }] }, 'Prod B': { production: [{ pipeline: 'Proy/Back', stages: ['DeployProd'] }] } } } }), 'scripts/nightly/dependencies/repos.json': { repos: [{ producto: 'Prod A', ado: 'Proy/RepoA', activo: true }, { producto: 'Prod C', ado: 'Proy/RepoC', activo: false, motivo: 'archivado' }] } });
  await conPestana({ fuentes: fuentesCon({ ops }), opciones: { lectores: { 'operations-config.js': OPS_FUTURO } } }, async ({ h, entrar }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    const nombres = r.productos.map((p) => `${p.producto}:${p.origen}`).sort();
    assert.deepStrictEqual(nombres, ['Prod A:dependencias', 'Prod A:deployments', 'Prod B:deployments', 'Prod C:dependencias']);
    const c = r.productos.find((p) => p.producto === 'Prod C');
    assert.strictEqual(c.activo, false); assert.strictEqual(c.motivo, 'archivado');
    assert.ok(r.productos.filter((p) => p.origen === 'deployments').length === 2, 'sólo los de deployments se editan (en Despliegues)');
  });
});

test('Personas_SinActividad_AparteYSinConfirmar', async () => {
  // una carpeta sin place.json, sin fecha y sin corridas va aparte: sin esto sale por confirmar, con el botón, y cuenta
  // en «N por confirmar»
  const ops = clon({ 'operations.json': opsBase() });
  const inf = H.informados({ 'maq-c': 'dev.c@ejemplo.test' });
  inf.maquinas['lab-1'] = { estado: 'no_informa', motivo: 'la máquina no subió place.json', corridas: 0 };
  await conPestana({ fuentes: fuentesCon({ ops, informados: inf }), opciones: { hoy: () => HOY } }, async ({ h, entrar }) => {
    const vista = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'personas');
    assert.deepStrictEqual(vista.extras.porConfirmar.map((m) => m.maquina), ['maq-c']);
    assert.deepStrictEqual(vista.extras.sinActividad, [{ maquina: 'lab-1' }]);
  });
});

test('T9 Personas_ConfirmarEscribeQuienYCuando_YQuitar @story-2.29 @ac-9', async () => {
  const ops = clon({ 'operations.json': opsBase() });
  const inf = H.informados({ 'maq-c': ' Dev.C@Ejemplo.test ', 'maq-d': null });
  await conPestana({ fuentes: fuentesCon({ ops, informados: inf }), opciones: { hoy: () => HOY } }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar('LEAD@acme.example');
    const tok = await token(lead);
    const vista = (await h.pedir('/api/config', { cookie: lead })).json.secciones.find((s) => s.id === 'personas');
    assert.deepStrictEqual(vista.extras.porConfirmar.map((m) => m.maquina).sort(), ['maq-c', 'maq-d']);
    const c = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { accion: 'confirm', maquina: 'maq-c', person: ' C@Acme.Example ', people: {} } })).json;
    assert.strictEqual(c.ok, true, JSON.stringify(c.problems));
    const doc = JSON.parse(c.texto);
    assert.deepStrictEqual(doc.people.machines['maq-c'], { person: 'c@acme.example', reported_sha256: sha('dev.c@ejemplo.test'), confirmed_by: 'lead@acme.example', confirmed_on: HOY });
    assert.ok(!c.texto.toLowerCase().includes('dev.c@ejemplo.test'), 'el correo informado no se escribe en claro');
    const d = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { accion: 'confirm', maquina: 'maq-d', person: 'd@acme.example', people: c.borrador.people } })).json;
    assert.strictEqual(d.ok, true, JSON.stringify(d.problems));
    assert.strictEqual(JSON.parse(d.texto).people.machines['maq-d'].reported_sha256, null);
    // una entrada mal formada no pasa: la valida el lector
    const mal = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { people: { machines: { 'maq-c': { person: 'c@acme.example', reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-13-40' } } } } })).json;
    assert.strictEqual(mal.ok, false);
    assert.ok(mal.problems.some((p) => p.path === 'people.machines.maq-c.confirmed_on'));
    // «Quitar»: el borrador sin la entrada
    const sin = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { people: {} } })).json;
    assert.strictEqual(sin.ok, true);
    assert.ok(!JSON.parse(sin.texto).people || !JSON.parse(sin.texto).people.machines);
  });
});

test('T10 Personas_CorreccionDeDondeTrabaja @story-2.29 @ac-9', async () => {
  // las personas de la sección salen de «Quién entra al sitio»: las dos están en la lista
  const lista = [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV] }, { role: 'dev', emails: ['caido@acme.example'] }];
  const machines = { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' }, 'maq-x': { person: 'caido@acme.example', reported_sha256: sha('otro@acme.example'), confirmed_by: LEAD, confirmed_on: '2026-10-01' } };
  const config = opsBase({ site: { access: lista }, people: { machines } });
  const ops = clon({ 'operations.json': config });
  const inf = H.informados({ 'maq-a': null, 'maq-x': 'nuevo@acme.example' });
  await conPestana({ fuentes: fuentesCon({ ops, config, informados: inf }) }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD);
    const tok = await token(lead);
    const p = (await h.pedir('/api/config', { cookie: lead })).json.secciones.find((s) => s.id === 'personas');
    const personas = p.extras.personas.map((x) => x.correo).sort();
    assert.deepStrictEqual(personas, ['caido@acme.example', DEV], 'la persona con todo caído también');
    assert.strictEqual(p.extras.personas.find((x) => x.correo === 'caido@acme.example').caida, true);
    const r = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { people: { machines, projects: { [DEV]: { add: ['Gama'], remove: ['Alfa'] } } } } })).json;
    assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
    assert.deepStrictEqual(JSON.parse(r.texto).people.projects[DEV], { add: ['Gama'], remove: ['Alfa'] });
  });
  // operations.json que no valida: el último bueno con el motivo y desde cuándo; vencido, no propone
  const rota = clon({ 'operations.json': '{ roto' });
  for (const [estado, rx, editable] of [[{ bandaConfig: { desde: AHORA - 2 * 3600000, motivo: 'problemas en owners' } }, /último bueno/, true], [{ frenado: { desde: AHORA - 3600000, fallaDesde: AHORA - 25 * 3600000 } }, /venció/, false]]) {
    await conPestana({ fuentes: fuentesCon({ ops: rota, config, estado }) }, async ({ h, entrar }) => {
      const r = await h.pedir('/api/config', { cookie: await entrar(LEAD) });
      // con el sitio frenado contesta 503 a todos: la sección no se ve; con la banda, se ve el último bueno
      if (estado.frenado) { assert.strictEqual(r.status, 503); return; }
      const p = r.json.secciones.find((s) => s.id === 'personas');
      assert.match(p.extras.ultimoBueno, rx);
      // el instante aparte, y el pedazo en UTC que la pantalla cambia por la hora de quien mira, dentro del aviso
      if (estado.bandaConfig) {
        assert.strictEqual(p.extras.ultimoBuenoDesde, new Date(estado.bandaConfig.desde).toISOString());
        assert.ok(p.extras.ultimoBueno.includes(p.extras.ultimoBuenoHoraUtc), `${p.extras.ultimoBueno} | ${p.extras.ultimoBuenoHoraUtc}`);
      }
      assert.strictEqual(!p.soloLectura, editable);
    });
  }
});

// ── «En qué proyectos trabaja cada uno»: las personas de la lista de acceso, lo deducido como sugerencia ──────────

test('T5 Personas_DeLaListaDeAcceso', async () => {
  const SIN = 'sin.maquina@acme.example';
  const config = opsBase({ site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [SIN, 'otro.correo@acme.example'] }] },
    people: { projects: { 'declarada@acme.example': { add: ['Gama'] } } } });
  const ops = clon({ 'operations.json': config });
  await conPestana({ fuentes: fuentesCon({ ops, config }) }, async ({ h, entrar }) => {
    const p = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'personas');
    const correos = p.extras.personas.map((x) => x.correo);
    assert.ok(correos.includes(SIN), 'una persona de la lista sin máquina aparece (por su primer correo)');
    assert.ok(!correos.includes('otro.correo@acme.example'), 'una vez por persona, no por correo');
    assert.ok(correos.includes('declarada@acme.example'), 'quien ya tiene algo declarado también');
    assert.ok(!correos.includes(LEAD), 'quien mantiene ve todo: no se le declaran productos');
  });
});

test('T6 Sugerencia_SeAcepta', async () => {
  // del lado del servidor: lo deducido que no está declarado llega como sugerencia
  const config = opsBase({ site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV] }] }, people: { projects: { [DEV]: { add: ['Alfa'] } } } });
  const modelo = {
    pedidos: { estado: 'medido', fecha: HOY, lista: [{ id: 1, proyecto: 'Beta', tipo: 'Bug', estado: 'Active', asignado: DEV, dias: 1 }, { id: 2, proyecto: 'Alfa', tipo: 'Bug', estado: 'Active', asignado: DEV, dias: 1 }] },
    productos: [{ producto: 'Alfa', proyectos: ['Alfa'], rutas: [] }, { producto: 'Beta', proyectos: ['Beta'], rutas: [] }],
  };
  const repos = [{ producto: 'Alfa', ruta: 'Alfa/Web', ado: 'Alfa/Web' }, { producto: 'Beta', ruta: 'Beta/Front', ado: 'Beta/Front' }];
  const ops = clon({ 'operations.json': config });
  await conPestana({ fuentes: fuentesCon({ ops, config, modelo, repos, informados: H.informados({}) }) }, async ({ h, entrar }) => {
    const p = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'personas');
    const dev = p.extras.personas.find((x) => x.correo === DEV);
    assert.deepStrictEqual(dev.sugeridos, ['Beta'], 'Beta por su pedido; Alfa ya está declarado');
  });
  // en la pantalla: «sugerido: Beta» con Aceptar, que lo suma a lo declarado; Quitar saca de lo declarado
  const seccion = { id: 'personas', titulo: 'personas', repo: 'operaciones', estado: 'cargado', soloLectura: false, motivo: null, problems: [], avisos: [],
    borrador: { people: { projects: { [DEV]: { add: ['Alfa'] } } } }, extras: { personas: [{ correo: DEV, sugeridos: ['Beta'], caida: false }] } };
  const pa = await pantallaFalsa([seccion]);
  assert.strictEqual(pa.error, null);
  assert.ok(pa.textoDe('personas').includes('sugerido: Beta'), pa.textoDe('personas'));
  await pa.click('Aceptar', 'personas');
  assert.ok(!pa.textoDe('personas').includes('sugerido: Beta'), 'aceptada deja de ser sugerencia');
  await pa.click('Revisar cambios', 'personas');
  const rev = pa.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop();
  assert.deepStrictEqual(rev.cuerpo.borrador.people.projects[DEV].add, ['Alfa', 'Beta'], 'Aceptar la sumó a lo declarado');
  // «Quitar» sobre un declarado lo saca de add (y no escribe un remove)
  const pq = await pantallaFalsa([{ ...seccion, borrador: { people: { projects: { [DEV]: { add: ['Alfa', 'Beta'] } } } }, extras: { personas: [{ correo: DEV, sugeridos: [], caida: false }] } }]);
  // cada producto es una etiqueta con su propia ×, que dice qué quita
  const quitar = pq.todo(pq.sec('personas')).find((n) => n.tag === 'button' && n.textContent === '×' && n.attrs['data-producto'] === 'Beta' && n.attrs['aria-label'] === 'Quitar Beta');
  assert.ok(quitar, 'cada declarado tiene su × con su nombre');
  assert.ok(!pq.todo(pq.sec('personas')).some((n) => n.tag === 'button' && n.textContent === 'Quitar'), 'sin «Quitar» sueltos que no dicen qué quitan');
  assert.ok(pq.textoDe('personas').includes('Quienes mantienen el sitio ven todo: no hace falta agregarlos acá.'), 'la línea de arriba');
  quitar.on.click({});
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  await pq.click('Revisar cambios', 'personas');
  const rq = pq.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop();
  assert.deepStrictEqual(rq.cuerpo.borrador.people.projects[DEV], { add: ['Alfa'] });
});

// lo declarado bajo otro correo de la persona, o con mayúsculas, la pantalla lo ve igual
test('T11 Personas_DeclaradoBajoOtroCorreo_SeVeYSeEdita', async () => {
  const OTRO = 'segundo.correo@acme.example';
  const machines = { 'maq-b': { person: OTRO, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } };
  const config = opsBase({ site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV, OTRO] }] },
    people: { machines, projects: { 'Segundo.Correo@acme.example': { add: ['Alfa'] } } } });
  const ops = clon({ 'operations.json': config });
  const modelo = { productos: [{ producto: 'Alfa', proyectos: ['Alfa'], rutas: [] }] };
  const inf = H.informados({ 'maq-b': 'otro.distinto@acme.example' });
  await conPestana({ fuentes: fuentesCon({ ops, config, modelo, informados: inf }) }, async ({ h, entrar }) => {
    const p = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'personas');
    const fila = p.extras.personas.find((x) => x.correo === DEV);
    assert.strictEqual(fila.clave, 'Segundo.Correo@acme.example', 'la pantalla edita la clave que ya existe, con su grafía');
    assert.strictEqual(fila.caida, true, 'la máquina de su otro correo cuenta (informa otro correo: no confirmada)');
  });
  const seccion = { id: 'personas', titulo: 'personas', repo: 'operaciones', estado: 'cargado', soloLectura: false, motivo: null, problems: [], avisos: [],
    borrador: { people: { projects: { 'Segundo.Correo@acme.example': { add: ['Alfa'] } } } }, extras: { personas: [{ correo: DEV, clave: 'Segundo.Correo@acme.example', sugeridos: ['Beta'], caida: false }] } };
  const pa = await pantallaFalsa([seccion]);
  // lo declarado bajo el otro correo se ve: «ve los productos:» con la etiqueta de Alfa y su ×
  assert.ok(pa.todo(pa.sec('personas')).some((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Quitar Alfa'), pa.textoDe('personas'));
  await pa.click('Aceptar', 'personas');
  await pa.click('Revisar cambios', 'personas');
  const rev = pa.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop();
  assert.deepStrictEqual(rev.cuerpo.borrador.people.projects, { 'Segundo.Correo@acme.example': { add: ['Alfa', 'Beta'] } }, 'una sola clave, la que ya estaba');
});

test('T7 QuitadosViejos_SeAvisanYSeLimpian', async () => {
  const seccion = { id: 'personas', titulo: 'personas', repo: 'operaciones', estado: 'cargado', soloLectura: false, motivo: null, problems: [], avisos: [],
    borrador: { people: { projects: { [DEV]: { add: ['Alfa'], remove: ['Beta'] }, 'solo.quitados@acme.example': { remove: ['Gama'] } } } },
    extras: { personas: [{ correo: DEV, sugeridos: [], caida: false }] } };
  const p = await pantallaFalsa([seccion]);
  assert.strictEqual(p.error, null);
  assert.ok(p.textoDe('personas').includes('hay quitados viejos que ya no hacen nada'), p.textoDe('personas'));
  await p.click('Revisar cambios', 'personas');
  const rev = p.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop();
  assert.deepStrictEqual(rev.cuerpo.borrador.people.projects, { [DEV]: { add: ['Alfa'] } }, 'el borrador que se propone ya no trae los quitados');
  // sin quitados, no hay aviso
  const sin = await pantallaFalsa([{ ...seccion, borrador: { people: { projects: { [DEV]: { add: ['Alfa'] } } } }, extras: { personas: [{ correo: DEV, sugeridos: [], caida: false }] } }]);
  assert.ok(!sin.textoDe('personas').includes('quitados viejos'));
});

test('T11 Sitio_MantenedoresVaciaNoSePropone_CorreoMalFormado @story-2.29 @ac-10', async () => {
  const ops = clon({ 'operations.json': opsBase() });
  await conPestana({ fuentes: fuentesCon({ ops }) }, async ({ entrar, token, escribir }) => {
    const lead = await entrar(LEAD);
    const tok = await token(lead);
    const rev = async (site) => (await escribir('/api/config/revisar', lead, tok, { seccion: 'sitio', borrador: { site } })).json;
    const vacia = await rev({ maintainers: [] });
    assert.strictEqual(vacia.ok, false);
    assert.ok(vacia.problems.some((p) => /quedaría sin nadie que pueda entrar a esta pestaña/.test(p.message)));
    const mal = await rev({ maintainers: ['sin-arroba'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs', sas: 'x' } });
    assert.strictEqual(mal.ok, false);
    assert.deepStrictEqual(mal.problems.map((p) => p.path).sort(), ['site.mailbox.sas', 'site.maintainers.0']);
    const sinMi = await rev({ maintainers: ['otra@acme.example'] });
    assert.strictEqual(sinMi.ok, true);
    assert.match(sinMi.advertencia, /no estás en la lista que proponés: al mergear perdés el acceso/);
  });
});

test('T13 Umbrales_SinArchivoDeLaOrganizacion_SoloLectura @story-2.29 @ac-11', async () => {
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': opsBase() }) }) }, async ({ h, entrar }) => {
    const u = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'umbrales');
    assert.strictEqual(u.soloLectura, true);
    assert.match(u.motivo, /no tiene su sources\.json/);
    assert.ok(u.borrador && Object.keys(u.borrador).length > 0, 'se muestran los del arnés');
  });
});

test('T30 Umbrales_SinMarcaDelNocturno_SoloLectura @story-2.29 @ac-11', async () => {
  for (const [marca, soloLectura] of [[null, true], [{ files: { 'scripts/nightly/dashboard/sources.json': 'abc' } }, false]]) {
    const ops = clon({ 'operations.json': opsBase(), 'scripts/nightly/dashboard/sources.json': SOURCES_ORG, '.dashboard/applied-config.json': marca });
    await conPestana({ fuentes: fuentesCon({ ops }) }, async ({ h, entrar }) => {
      const u = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'umbrales');
      assert.strictEqual(Boolean(u.soloLectura), soloLectura, JSON.stringify(u));
      // el motivo dice qué pasa y qué hacer, sin la ruta de la marca ni la palabra «nocturno» (A178)
      if (soloLectura) {
        assert.match(u.motivo, /la máquina que corre la noche todavía no lee este archivo/);
        assert.match(u.motivo, /actualizá el arnés en esa máquina/);
        assert.doesNotMatch(u.motivo, /\.dashboard\/|applied-config|nocturno/);
      }
    });
  }
});

test('T8 Stages_PropuestosConLaCredencialDePipelines_NadaSinConfirmar @story-2.29 @ac-8', async () => {
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  const { arrancarGithubFalso } = require('./lib/fake-github-api.js');
  let ado, gh;
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'ops' });
    gh = await arrancarGithubFalso({ owner: 'acme', repo: 'producto' });
    ado.st.timeline = [{ type: 'Stage', identifier: 'Deploy', name: 'Desplegar a staging' }, { type: 'Stage', identifier: 'DeployProd', name: 'Producción' }, { type: 'Job', identifier: 'j', name: 'x' }];
    gh.st.environments = [{ name: 'staging' }, { name: 'production' }];
    ado.st.builds = { 42: [{ id: 7 }], 43: [{ id: 8 }] };
    const ops = clon({ 'operations.json': opsBase() });
    const remotos = { operaciones: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'ops', web: 'https://dev.azure.example/acme/Proy/_git/ops' } };
    await conPestana({ fuentes: fuentesCon({ ops }), env: { SITE_PIPELINES_TOKEN: 'pip' }, opciones: { remotos, urlBase: { azure: ado.base, github: gh.base } } }, async ({ entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      const r = (await escribir('/api/config/stages', lead, tok, { pipeline: '42' })).json;
      assert.strictEqual(r.ok, true, JSON.stringify(r));
      assert.deepStrictEqual(r.propuestos, [{ identificador: 'Deploy', nombre: 'Desplegar a staging', estado: 'propuesto' }, { identificador: 'DeployProd', nombre: 'Producción', estado: 'propuesto' }]);
      assert.ok(!ado.llamadas.some((c) => c.method !== 'GET'), 'nada se escribe: la propuesta sólo lee');
      ado.st.pipelines403 = true;
      const sin = (await escribir('/api/config/stages', lead, tok, { pipeline: '43' })).json;
      assert.strictEqual(sin.ok, false); assert.match(sin.message, /escribí el stage a mano/); assert.match(sin.message, /403/);
      const g1 = (await escribir('/api/config/stages', lead, tok, { pipeline: 'acme/producto' })).json;
      assert.deepStrictEqual(g1.propuestos.map((x) => x.identificador), ['staging', 'production']);
    });
    await conPestana({ fuentes: fuentesCon({ ops }), opciones: { remotos, urlBase: { azure: ado.base, github: gh.base } } }, async ({ entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      assert.match((await escribir('/api/config/stages', lead, tok, { pipeline: '42' })).json.message, /no configurado: escribí el stage a mano/);
      assert.match((await escribir('/api/config/stages', lead, tok, { pipeline: 'acme/producto' })).json.message, /no configurado: escribí el environment a mano/);
    });
  } finally { await cerrarTodos(ado, gh); }
});

test('T14b Versiones_EnLaPestana_ConLaPersonaConfirmada @story-2.29 @ac-13', async () => {
  const espejo = tmp('site-config-espejo-');
  const d = path.join(espejo, 'maq-a', 'registros', 'v20261015T100000000Z'); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'place.json'), JSON.stringify({ install: { version: '2026.10.15.48' } }));
  const config = opsBase({ people: { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } });
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': config }), config, espejo }) }, async ({ h, entrar }) => {
    const v = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.versiones;
    assert.deepStrictEqual(v.map((x) => [x.maquina, x.persona, x.estado]), [['maq-a', DEV, 'al_dia']]);
  });
});

test('T19 SinIdentidadDeEscritura_SoloLecturaYDescarga @story-2.29 @ac-19', async () => {
  const ops = clon({ 'operations.json': opsBase() });
  for (const env of [{}, { SITE_OPERATIONS_WRITE_TOKEN: 'w' }]) {
    await conPestana({ fuentes: fuentesCon({ ops }), env }, async ({ h, entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      const r = (await h.pedir('/api/config', { cookie: lead })).json;
      assert.strictEqual(r.proponer.operaciones.habilitado, false);
      assert.match(r.proponer.operaciones.motivo, env.SITE_OPERATIONS_WRITE_TOKEN ? /no reconozco la plataforma/ : /sin identidad de escritura/);
      const rev = (await escribir('/api/config/revisar', lead, tok, { seccion: 'responsables', borrador: { owners: { default: 'otro@acme.example' } } })).json;
      assert.strictEqual(rev.texto, ORG.formatJson({ ...opsBase(), owners: { default: 'otro@acme.example' } }), 'el JSON validado, para descargar');
      const p = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: rev.texto })).json;
      assert.strictEqual(p.ok, false);
    });
  }
});

test('T25 Mantenedores_CambianSoloAlMergearYReleer @story-2.29 @ac-10', async () => {
  const M2 = 'm2@acme.example';
  const fuentes = fuentesCon({ ops: clon({ 'operations.json': opsBase({ site: { maintainers: [LEAD, M2] } }) }), config: opsBase({ site: { maintainers: [LEAD, M2] } }) });
  await conPestana({ fuentes }, async ({ h, entrar, token, escribir }) => {
    const m2 = await entrar(M2); const lead = await entrar(LEAD); const tok = await token(lead);
    const rev = (await escribir('/api/config/revisar', lead, tok, { seccion: 'sitio', borrador: { site: { maintainers: [LEAD] } } })).json;
    assert.strictEqual(rev.ok, true);
    assert.strictEqual((await h.pedir('/api/config', { cookie: m2 })).status, 200, 'mientras el pedido está abierto, m2 sigue entrando');
    fuentes.st.config = opsBase({ site: { maintainers: [LEAD] } });   // el merge y el refresco del sitio
    assert.strictEqual((await h.pedir('/api/config', { cookie: m2 })).status, 403, 'después del refresco, 403 sin cerrar su sesión');
  });
});

test('T32 Paridad_SinArchivoDeHoy_SinListaOListaIlegible @story-2.29 @ac-25 @ac-27', async () => {
  const lista = { grupos: { web: { repos: [{ ruta: 'a/f', producto: 'A' }] } }, rasgos: [], diferencias_declaradas: [] };
  const casos = [
    [{ 'scripts/ci/product-parity.json': lista }, /no medido: la noche no dejó la paridad/],
    [{}, /todavía no hay una lista de qué se compara entre los productos/],
    [{ 'scripts/ci/product-parity.json': { sin_productos: 'copia pública', grupos: {}, rasgos: [], diferencias_declaradas: [] } }, /sin productos/],
    [{ 'scripts/ci/product-parity.json': '{ rota' }, /no se pudo leer|no es JSON/],
  ];
  for (const [archivos, rx] of casos) {
    await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': opsBase(), ...archivos }) }) }, async ({ h, entrar }) => {
      const p = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'paridad');
      assert.match(`${p.motivo || ''} ${p.vista ? p.vista.texto : ''}`, rx, JSON.stringify(p));
    });
  }
});

test('T36 Proyectos_SinDetalleDeParidad @story-2.29 @ac-28', async () => {
  const modelo = { productos: [{ producto: 'A', proyectos: ['P'], rutas: ['a/f'] }], productosFuente: { estado: 'medido' }, proyectos: { estado: 'medido', lista: [] }, paridad: { estado: 'medido', fecha: HOY, por_ruta: [{ ruta: 'a/f', estado: 'medido', divergencias: 1, vencidas: 0 }], divergencias: [{ que: 'marcador-que', tienen: ['x'], no_tienen: ['a/f'] }] } };
  const fuentes = fuentesCon({ ops: clon({ 'operations.json': opsBase() }) });
  fuentes.st.modelo = modelo;
  await conPestana({ fuentes }, async ({ h, entrar }) => {
    const r = await h.pedir('/proyectos', { cookie: await entrar(LEAD) });
    assert.strictEqual(r.status, 200);
    assert.match(r.texto, /1 divergencia/);
    for (const x of ['marcador-que', 'no_tienen', 'tienen']) assert.ok(!r.texto.includes(x), `sin ${x}`);
  });
});

// ── proponer desde la pestaña: el repo de operaciones por HTTP y las APIs falsas ─────────────────────────────────
const { crearRepoHttp, hayHttpBackend } = require('./lib/git-http-repo.js');
const SIN_BACKEND = !hayHttpBackend() && !process.env.CI && 'git http-backend no está en esta máquina: el repo por HTTP no se puede armar';
const ESCRITURA = `w-${crypto.randomBytes(6).toString('hex')}`;
const CAB = `Basic ${Buffer.from(`x-access-token:${ESCRITURA}`).toString('base64')}`;

/** El repo de operaciones servido por HTTP y el clon del sitio sobre él (como lo baja sources.js). */
async function opsPorHttp(archivos) {
  const raiz = tmp('site-config-http-');
  const r = await crearRepoHttp({ raiz, nombre: 'ops.git', archivos, cabecera: CAB });
  const dir = path.join(raiz, 'clon-del-sitio');
  // 🔴 asíncrono: el repo HTTP vive en este mismo proceso, y un git sincrónico lo dejaría sin bucle para contestar
  try {
    await require('util').promisify(require('child_process').execFile)('git', ['-c', `http.extraheader=Authorization: ${CAB}`, 'clone', '-q', '--depth', '1', '--branch', 'main', r.url, dir], { env: require('../site/sources.js').entornoDeGit() });
  } catch (e) { await cerrarTodos(r); throw e; } // el clon falló: el servidor no queda abierto colgando la prueba
  return { r, dir };
}

/** Cierra todos los servidores que se llegaron a abrir, aunque uno falle al cerrar; el error de la prueba no se pisa. */
async function cerrarTodos(...servidores) {
  await Promise.allSettled(servidores.filter(Boolean).map((s) => s.cerrar()));
}

test('T16 Proponer_ArchivoCambio_NoCreaNada @story-2.29 @ac-16', { skip: SIN_BACKEND }, async () => {
  const { arrancarGithubFalso } = require('./lib/fake-github-api.js');
  // 🔴 todo servidor nace dentro del try: si el clon falla, el finally los cierra y la prueba no se cuelga (Windows)
  let gh, r, dir;
  const remotos = { operaciones: { platform: 'github', org: 'acme', repo: 'ops', web: 'https://github.example/acme/ops' } };
  try {
    gh = await arrancarGithubFalso({ owner: 'acme', repo: 'ops' });
    gh.st.proteccion = { required_pull_request_reviews: { required_approving_review_count: 1 } };
    ({ r, dir } = await opsPorHttp({ 'operations.json': opsBase() }));
    await conPestana({ fuentes: fuentesCon({ ops: dir }), env: { SITE_OPERATIONS_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { github: gh.base } } }, async ({ h, entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      const abierta = (await h.pedir('/api/config', { cookie: lead })).json;
      assert.strictEqual(abierta.proponer.operaciones.habilitado, true, JSON.stringify(abierta.proponer));
      const s = abierta.secciones.find((x) => x.id === 'responsables');
      const rev = (await escribir('/api/config/revisar', lead, tok, { seccion: 'responsables', borrador: { owners: { default: 'otro@acme.example' } } })).json;
      // otro commit cambia operations.json en main después de abrir la sección
      r.cambiar({ 'operations.json': ORG.formatJson(opsBase({ owners: { default: 'alguien@acme.example' } })) });
      const p = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: rev.texto, oid: s.oid })).json;
      assert.strictEqual(p.ok, false);
      assert.match(p.message, /el archivo cambió desde que lo abriste: recargá/);
      assert.deepStrictEqual(r.empujes, [], 'cero ramas');
      assert.strictEqual(g(dir, 'status', '--porcelain'), '', 'el clon limpio');
      assert.strictEqual(g(dir, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
    });
  } finally { await cerrarTodos(r, gh); }
});

test('T39b Pestana_ProponerArchivoPorArchivo_ConElFiltroDeRuta @story-2.30 @ac-22b', { skip: SIN_BACKEND }, async () => {
  // con una «Required reviewers» que sólo cubre operations.json, la pantalla recibe el estado de cada archivo
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  let ado, r, dir;
  const remotos = { operaciones: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'ops', web: 'https://dev.azure.com/acme/Proy/_git/ops' } };
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'ops' });
    ado.st.politicas = [{ isEnabled: true, isBlocking: true, type: { displayName: 'Required reviewers' },
      settings: { minimumApproverCount: 1, creatorVoteCounts: false, addedFilesOnly: false, requiredReviewerIds: ['grupo-de-quienes-mantienen'], filenamePatterns: ['/operations.json', '/pipelines/*'], scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
    ({ r, dir } = await opsPorHttp({ 'operations.json': opsBase() }));
    await conPestana({ fuentes: fuentesCon({ ops: dir }), env: { SITE_OPERATIONS_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { azure: ado.base } } }, async ({ h, entrar }) => {
      const lead = await entrar(LEAD);
      const p = (await h.pedir('/api/config', { cookie: lead })).json.proponer.operaciones;
      assert.strictEqual(p.porArchivo['operations.json'].habilitado, true, JSON.stringify(p));
      const umbrales = p.porArchivo['scripts/nightly/dashboard/sources.json'];
      assert.strictEqual(umbrales.habilitado, false, JSON.stringify(p));
      assert.match(umbrales.motivo, /la política de main no cubre scripts\/nightly\/dashboard\/sources\.json/);
      assert.strictEqual(p.habilitado, false, 'el estado del repo entero dice que no todo se propone');
    });
  } finally { await cerrarTodos(r, ado); }
});

test('T39c Pestana_ProponerPorArchivo_ConElNombreViejoDelPerfil @story-2.30 @ac-22b', async () => {
  // el perfil usa el nombre anterior del archivo (perfil-equipo.json): la sección lee y propone sobre ése, así que el estado de
  // «Proponer» tiene que estar también con ese nombre (la pantalla lo busca con el archivo que la sección resolvió)
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  const ops = clon({ 'operations.json': opsBase() });
  const perfil = clon({ 'team-repos.json': TR_BASE, 'team-layer.json': capa(ORG.MODELS_SINCE), 'perfil-equipo.json': {} });
  const remotos = { perfil: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'perfil', web: 'https://dev.azure.com/acme/Proy/_git/perfil' } };
  let ado;
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'perfil' });
    ado.st.politicas = [{ isEnabled: true, isBlocking: true, type: { displayName: 'Required reviewers' },
      settings: { minimumApproverCount: 1, creatorVoteCounts: false, addedFilesOnly: false, requiredReviewerIds: ['grupo-de-quienes-mantienen'], filenamePatterns: ['/perfil-equipo.json'], scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
    await conPestana({ fuentes: fuentesCon({ ops, perfil }), env: { ...PERFIL_ENV, SITE_PROFILE_WRITE_TOKEN: 'w' }, opciones: { remotos, urlBase: { azure: ado.base } } }, async ({ h, entrar }) => {
      const lead = await entrar(LEAD);
      const r = (await h.pedir('/api/config', { cookie: lead })).json;
      const sec = r.secciones.find((s) => s.id === 'paquetes');
      assert.strictEqual(sec.archivo, 'perfil-equipo.json', 'la sección resolvió el nombre viejo');
      const p = r.proponer.perfil;
      assert.ok(p.porArchivo && p.porArchivo['perfil-equipo.json'], JSON.stringify(p));
      assert.strictEqual(p.porArchivo['perfil-equipo.json'].habilitado, true, JSON.stringify(p));
      // y el nombre nuevo, que el filtro no cubre, no sale habilitado
      assert.strictEqual(p.porArchivo['team-profile.json'].habilitado, false, JSON.stringify(p));
    });
  } finally { await cerrarTodos(ado); }
});

test('T24 Github_MismaPestana_SegundoProveedor @story-2.29 @ac-22', { skip: SIN_BACKEND }, async () => {
  const { arrancarGithubFalso } = require('./lib/fake-github-api.js');
  const perfil = clon({ 'team-repos.json': { version: 1 }, 'team-layer.json': { requires: { harness: `>= ${ORG.TEAM_REPOS_SINCE}` } } });
  const remotos = { operaciones: { platform: 'github', org: 'acme', repo: 'ops', web: 'https://github.example/acme/ops' }, perfil: { platform: 'github', org: 'acme', repo: 'perfil', web: 'https://github.example/acme/perfil' } };
  let gh, r, dir;
  try {
    gh = await arrancarGithubFalso({ owner: 'acme', repo: 'ops' });
    gh.st.reglas = [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }];
    ({ r, dir } = await opsPorHttp({ 'operations.json': opsBase(), 'scripts/nightly/dashboard/sources.json': SOURCES_ORG, '.dashboard/applied-config.json': { files: { 'scripts/nightly/dashboard/sources.json': 'x' } }, 'scripts/ci/product-parity.json': { grupos: {}, rasgos: [], diferencias_declaradas: [] } }));
    await conPestana({ fuentes: fuentesCon({ ops: dir, perfil }), env: { SITE_OPERATIONS_WRITE_TOKEN: ESCRITURA, SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: 't' }, opciones: { remotos, urlBase: { github: gh.base } } }, async ({ h, entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      const r0 = (await h.pedir('/api/config', { cookie: lead })).json;
      assert.deepStrictEqual(r0.secciones.map((s) => s.id), ORG.SECCIONES.map((s) => s.id), 'las ocho secciones leen');
      assert.ok(r0.secciones.filter((s) => !['despliegues', 'canal'].includes(s.id)).every((s) => !['no_reader', 'ilegible'].includes(s.estado)), JSON.stringify(r0.secciones.map((s) => [s.id, s.estado])));
      assert.strictEqual(r0.proponer.operaciones.habilitado, true);
      const s = r0.secciones.find((x) => x.id === 'responsables');
      const rev = (await escribir('/api/config/revisar', lead, tok, { seccion: 'responsables', borrador: { owners: { default: 'otro@acme.example' } } })).json;
      const p = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: rev.texto, oid: s.oid })).json;
      assert.strictEqual(p.ok, true, p.message);
      assert.match(p.enlace, /^https:\/\/github\.example\/acme\/ops\/pull\/\d+$/);
      assert.strictEqual(r.empujes.length, 1);
      assert.match(r.empujes[0].ref, /^refs\/heads\/team-config\/operations-\d{8}-\d{6}$/);
      assert.strictEqual(r.empujes[0].forzado, false);
      const pedido = gh.llamadas.find((c) => c.method === 'POST' && /\/pulls$/.test(c.ruta));
      assert.match(JSON.stringify(pedido.cuerpo), /Pedido por lead@acme\.example desde el sitio/);
      assert.deepStrictEqual(gh.prohibidas(), [], 'nunca merge ni auto-merge');
      assert.strictEqual(g(dir, 'status', '--porcelain'), '');
    });
  } finally { await cerrarTodos(r, gh); }
});

// ── casos de borde de la pestaña ───────────────────────────────────────────────────────────
test('T31b Paridad_DivergenciasPorNombreDeProducto @story-2.29 @ac-25 — el control nombra cada repo por su producto (o «producto (ruta)»), no por la ruta', () => {
  const lista = { grupos: { backend: [{ ruta: 'Acme/Back', producto: 'Acme' }, { ruta: 'Beta/Back', producto: 'Beta' }, { ruta: 'Gama/Back', producto: 'Gama' }, { ruta: 'Gama/Back2', producto: 'Gama' }] }, rasgos: [], diferencias_declaradas: [] };
  const resultado = { fecha: HOY, estado: 'medido', divergencias: [{ grupo: 'backend', rasgo: 'r1', que: 'el rasgo uno', tienen: ['Acme', 'Beta'], no_tienen: ['Gama (Gama/Back)'] }] };
  const v = ORG.paridadPorProducto({ lista, resultado, hoy: HOY });
  assert.deepStrictEqual(v.productos.find((p) => p.producto === 'Gama').faltan.map((x) => x.que), ['el rasgo uno']);
  assert.deepStrictEqual(v.productos.find((p) => p.producto === 'Acme').faltan, []);
});

test('T8b Stages_DeOtroProyecto_ProyectoBarraNumero @story-2.29 @ac-8 — la definición se busca en el proyecto que se nombra', async () => {
  const RP = require(path.join(ROOT, 'scripts', 'lib', 'repo-proposal.js'));
  const urls = [];
  const f = async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ value: [] }), { status: 200 }); };
  const remote = { platform: 'azure', org: 'acme', project: 'ops-proj', repo: 'ops', web: 'x' };
  await RP.stagesPropuestos({ pipeline: 'producto-x/42', remote, token: 't', urlBase: { azure: 'http://127.0.0.1:9' }, fetch: f });
  assert.match(urls[0], /\/acme\/producto-x\/_apis\/build\/builds\?definitions=42&/);
  urls.length = 0;
  await RP.stagesPropuestos({ pipeline: '42', remote, token: 't', urlBase: { azure: 'http://127.0.0.1:9' }, fetch: f });
  assert.match(urls[0], /\/acme\/ops-proj\/_apis\//, 'sólo el número: el proyecto del repo de operaciones');
});

test('T22b Proponer_ExigeLaVersionYSoloLaSeccion @story-2.29 @ac-16 @ac-23 — sin oid no propone; un cambio fuera de la sección tampoco', async () => {
  const ops = clon({ 'operations.json': opsBase({ reviewers: { watcher: ['w@acme.example'] } }) });
  await conPestana({ fuentes: fuentesCon({ ops }), env: { SITE_OPERATIONS_WRITE_TOKEN: 'w' }, opciones: { remotos: { operaciones: { platform: 'github', org: 'acme', repo: 'ops', web: 'https://github.example/acme/ops' } }, fetch: async () => { throw new Error('no debería salir a la red'); } } }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD); const tok = await token(lead);
    const s = (await h.pedir('/api/config', { cookie: lead })).json.secciones.find((x) => x.id === 'responsables');
    const rev = (await escribir('/api/config/revisar', lead, tok, { seccion: 'responsables', borrador: { owners: { default: 'otro@acme.example' }, reviewers: { watcher: ['w@acme.example'] } } })).json;
    const sinOid = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: rev.texto })).json;
    assert.strictEqual(sinOid.ok, false); assert.match(sinOid.message, /falta la versión del archivo que abriste: recargá/);
    const otro = JSON.parse(rev.texto); otro.site.maintainers.push('intruso@acme.example');
    const fuera = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: ORG.formatJson(otro), oid: s.oid })).json;
    assert.strictEqual(fuera.ok, false); assert.match(fuera.message, /cambia site, que no es de esta sección/);
  });
});

test('T5b Lecturas_IlegiblesDicenElMotivo @story-2.29 @ac-5 @ac-7 @ac-11 @ac-25 — «no se pudo leer» nunca se muestra como vacío o «todavía no»', async (t) => {
  const ops = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': '{ roto', 'scripts/nightly/dashboard/sources.json': SOURCES_ORG, '.dashboard/applied-config.json': '{ roto', 'scripts/ci/product-parity.json': { grupos: {}, rasgos: [], diferencias_declaradas: [] }, [`.dashboard/paridad/paridad-${HOY}.json`]: '{ roto' });
  await conPestana({ fuentes: fuentesCon({ ops }), opciones: { hoy: () => HOY } }, async ({ h, entrar }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    assert.match(r.productosMotivo || '', /repos\.json\) no se pudo leer/);
    const u = r.secciones.find((s) => s.id === 'umbrales');
    assert.match(u.motivo, /la marca .*applied-config\.json.* no se pudo leer/);
    const p = r.secciones.find((s) => s.id === 'paridad');
    assert.match(p.vista.texto, /no se pudo leer el resultado de hoy/);
  });
  // el espejo del buzón con una carpeta de registros que no se puede leer: la máquina sale «no medido», no desaparece.
  // Como administrador los permisos no frenan la lectura: ese caso no se puede armar y se dice, no pasa en silencio
  if (process.getuid && process.getuid() === 0) { t.diagnostic('NO MEDIDO: corriendo como root, una carpeta sin permisos se lee igual'); return; }
  // en Windows chmod no quita el permiso de lectura: la carpeta «ilegible» no se puede armar, y se dice
  if (process.platform === 'win32') { t.diagnostic('NO MEDIDO: en Windows chmod no saca la lectura, una carpeta «sin permisos» se lee igual'); return; }
  const espejo = tmp('site-config-espejo-');
  fs.mkdirSync(path.join(espejo, 'maq-z', 'registros'), { recursive: true });
  fs.chmodSync(path.join(espejo, 'maq-z', 'registros'), 0o000);
  try {
    const filas = ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.15.48', ahora: AHORA });
    assert.deepStrictEqual(filas.map((x) => [x.maquina, x.estado]), [['maq-z', 'no_medido']]);
  } finally { fs.chmodSync(path.join(espejo, 'maq-z', 'registros'), 0o755); }
});

/** Corre el código de pantalla con un documento mínimo y el `fetch` dado; devuelve el texto que quedó en la pestaña. */
async function correrPantalla(fetchFalso) {
  const nodo = () => { const n = { hijos: [], textContent: '', attrs: {}, setAttribute(k, v) { n.attrs[k] = v; }, appendChild(c) { n.hijos.push(c); return c; }, addEventListener() {}, replaceChildren(...cs) { n.hijos = cs; } }; return n; };
  const app = nodo();
  const document = { querySelector: () => null, getElementById: (id) => (id === 'config-app' ? app : null), createElement: () => nodo() };
  new Function('document', 'fetch', ORG.pantalla())(document, fetchFalso);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const textos = (n) => [n.textContent, ...(n.hijos || []).flatMap(textos)].filter(Boolean);
  return textos(app).join(' | ');
}

test('T4b Pantalla_UnPedidoCortadoNoQuedaColgado @story-2.29 @ac-18 — la llamada de la pantalla siempre termina con un mensaje', async () => {
  const cortado = await correrPantalla(() => Promise.reject(new Error('se cortó la red')));
  assert.match(cortado, /no pude hablar con el sitio \(se cortó la red\)/);
  const noJson = await correrPantalla(() => Promise.resolve({ status: 502, json: () => Promise.reject(new Error('no es JSON')) }));
  assert.match(noJson, /el sitio contestó con un error \(502\)/);
});

test('Pantalla_RechazoEnLlano_NuncaRespuestaN @story-2.38 @ac-4 — un rechazo dice por qué y qué hacer', async () => {
  const vacio = (status) => () => Promise.resolve({ status, json: () => Promise.reject(new Error('cuerpo vacío')) });
  const casos = [
    [vacio(401), /la sesión venció o se cerró: recargá la página/],
    // el sitio manda su motivo en cada 403: uno vacío lo dio lo que está delante (el candado de la nube)
    [vacio(403), /la rechazó lo que está delante del sitio, no el sitio: recargá la página.*quien mantiene/],
    [vacio(503), /el sitio está cargando o frenado: probá de nuevo en unos segundos/],
    [vacio(418), /el sitio contestó con un error \(418\)/],
    // con el mensaje del servidor, ése (aunque el JSON no traiga `ok`)
    [() => Promise.resolve({ status: 403, json: () => Promise.resolve({ ok: false, codigo: 'sin_rol', message: 'tu cuenta ana@acme.example no está entre los que mantienen el sitio' }) }), /tu cuenta ana@acme\.example no está entre los que mantienen el sitio/],
    // un JSON sin `message`: el llano de su estado
    [() => Promise.resolve({ status: 403, json: () => Promise.resolve({ ok: false }) }), /la rechazó lo que está delante del sitio/],
  ];
  for (const [f, rx] of casos) {
    const t = await correrPantalla(f);
    assert.match(t, rx);
    assert.doesNotMatch(t, /respuesta \d{3}/, 'nunca «respuesta N» suelto');
  }
});

test('T8c Stages_NombresDePuntos_Rechazados @story-2.29 @ac-8 — un proyecto, dueño o repo «.» o «..» no arma una ruta que sube de nivel', async () => {
  const RP = require(path.join(ROOT, 'scripts', 'lib', 'repo-proposal.js'));
  const urls = [];
  const f = async (url) => { urls.push(String(url)); return new Response('{}', { status: 200 }); };
  const remote = { platform: 'azure', org: 'acme', project: 'ops-proj', repo: 'ops', web: 'x' };
  for (const p of ['../1', './1', '../repo', 'acme/..', '../..']) {
    const r = await RP.stagesPropuestos({ pipeline: p, remote, token: 't', urlBase: { azure: 'http://127.0.0.1:9', github: 'http://127.0.0.1:9' }, fetch: f });
    assert.strictEqual(r.ok, false, p);
    assert.match(r.message, /no reconozco el pipeline/, p);
  }
  assert.deepStrictEqual(urls, [], 'ninguna llamada');
});

test('T28c Umbrales_SoloLectura_ControlesApagados — una sección «sólo para mirar» no ofrece nada que parezca editable', async () => {
  const creados = [];
  const nodo = (tag) => { const n = { tag, hijos: [], textContent: '', attrs: {}, setAttribute(k, v) { n.attrs[k] = v; }, appendChild(c) { n.hijos.push(c); return c; }, addEventListener() {}, replaceChildren(...cs) { n.hijos = cs; } }; creados.push(n); return n; };
  const app = nodo('div');
  const document = { querySelector: () => null, getElementById: (id) => (id === 'config-app' ? app : null), createElement: (t) => nodo(t) };
  const umbrales = (soloLectura) => ({ id: 'umbrales', titulo: 'Umbrales', repo: 'operaciones', estado: 'cargado', soloLectura, motivo: soloLectura ? 'tu nocturno todavía no lee este archivo' : null, borrador: { thresholds: { suites_rojas: { direction: 'menor_es_mejor', ok_max: 0, bad_min: 3 } } }, problems: [], avisos: [] });
  const correr = async (soloLectura) => {
    creados.length = 0;
    const respuesta = { ok: true, secciones: [umbrales(soloLectura), { id: 'canal', titulo: 'Canal', repo: 'operaciones', estado: 'cargado', soloLectura: false, borrador: { notify: 'x' }, problems: [], avisos: [] }], proponer: {}, versiones: [], productos: [] };
    new Function('document', 'fetch', ORG.pantalla())(document, () => Promise.resolve({ status: 200, json: () => Promise.resolve(respuesta) }));
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    const dentro = (n, id) => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(n); return out; };
    const sec = (id) => creados.find((n) => n.attrs.id === `seccion-${id}`);
    const controles = (id) => dentro(sec(id)).filter((n) => ['input', 'select', 'textarea', 'button'].includes(n.tag));
    return { umb: controles('umbrales'), canal: controles('canal') };
  };
  const solo = await correr(true);
  assert.ok(solo.umb.some((n) => n.tag === 'select') && solo.umb.some((n) => n.tag === 'input'), 'el editor de umbrales se dibuja');
  for (const n of solo.umb) assert.strictEqual(n.attrs.disabled, 'disabled', `${n.tag} ${n.attrs['data-path'] || n.textContent} apagado`);
  assert.ok(solo.canal.some((n) => n.tag === 'textarea' && !n.attrs.disabled), 'la sección vecina, editable, no se contagia');
  const editable = await correr(false);
  assert.ok(editable.umb.filter((n) => n.tag !== 'button').every((n) => !n.attrs.disabled), 'sin sólo lectura, los campos se editan');
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8'), /\.form-block select:disabled[^{]*\{[^}]*opacity/, 'y se ven apagados');
});

/** La pestaña con pestañas: corre la pantalla con `secciones` y `extras`, el ancla dada, y devuelve los nodos creados. */
async function pantallaConPestanas({ secciones, extras = {}, hash = '', idioma = 'es' }) {
  const creados = [];
  const nodo = (tag) => { const n = { tag, hijos: [], textContent: '', attrs: {}, on: {}, setAttribute(k, v) { n.attrs[k] = v; }, appendChild(c) { n.hijos.push(c); return c; }, addEventListener(e, f) { n.on[e] = f; }, replaceChildren(...cs) { n.hijos = cs; } }; creados.push(n); return n; };
  const app = nodo('div');
  const document = { querySelector: () => null, getElementById: (id) => (id === 'config-app' ? app : creados.find((n) => n.attrs.id === id) || null), createElement: (t) => nodo(t) };
  const respuesta = Object.assign({ ok: true, secciones, proponer: {}, versiones: [], productos: [] }, extras);
  const llamadas = [];
  new Function('document', 'fetch', 'location', ORG.pantalla(idioma))(document, (ruta, opts) => { llamadas.push({ ruta, cuerpo: opts && opts.body ? JSON.parse(opts.body) : null }); return Promise.resolve({ status: 200, json: () => Promise.resolve(respuesta) }); }, { hash });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const dentro = (n) => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(n); return out; };
  const visibles = dentro(app).filter((n) => n.attrs.role === 'tabpanel' && !n.attrs.hidden).map((n) => n.attrs.id);
  const tabs = dentro(app).filter((n) => n.attrs.role === 'tab').map((n) => ({ id: n.attrs.id, sel: n.attrs['aria-selected'], cuenta: (n.hijos.find((h) => /cuenta/.test(h.attrs.class || '')) || {}).textContent || '' }));
  const panelDe = (id) => dentro(app).filter((n) => n.attrs.role === 'tabpanel').find((p) => dentro(p).some((x) => x.attrs.id === id));
  return { app, tabs, visibles, panelDe, resumen: app.hijos[0], llamadas, creados };
}
// las firmas retiradas (ya no apagan nada) van juntas en un renglón sin selectores (A184): las pruebas que recorren el
// catálogo firma por firma las saltean
const esRetirada = (id) => /\(retirada/.test(String((require(path.join(ROOT, 'scripts', 'lib', 'signatures.js')).SIGNATURES.find((f) => f.id === id) || {}).approves || ''));
const SEC = (id, extra = {}) => Object.assign({ id, titulo: id, repo: 'operaciones', estado: 'cargado', soloLectura: false, borrador: {}, problems: [], avisos: [] }, extra);
const TODAS = ['sitio', 'personas', 'responsables', 'repos', 'despliegues', 'paridad', 'ado', 'canal', 'espera', 'umbrales', 'respuesta', 'modelos', 'suites', 'integraciones', 'hilos', 'actualizacion', 'instalacion'];

test('Pestanas_PorTema_UnaVisible — las secciones se reparten en siete pestañas por tema y el resumen queda arriba de todas', async () => {
  const r = await pantallaConPestanas({ secciones: TODAS.map((id) => SEC(id)) });
  assert.deepStrictEqual(r.tabs.map((t) => t.id), ['tab-quien', 'tab-repos', 'tab-modelos', 'tab-merge', 'tab-credenciales', 'tab-avisos', 'tab-instalacion']);
  assert.deepStrictEqual(r.visibles, ['pestana-quien'], 'sin ancla, se abre la primera y las otras quedan ocultas');
  const esperado = { quien: ['sitio', 'personas', 'responsables'], repos: ['repos', 'despliegues', 'paridad', 'productos'], modelos: ['modelos', 'respuesta', 'umbrales'], merge: ['suites'], credenciales: ['integraciones', 'ado', 'buzon-de-las-maquinas'], avisos: ['canal', 'espera', 'hilos'], instalacion: ['actualizacion', 'instalacion', 'versiones'] };
  for (const [tab, ids] of Object.entries(esperado)) for (const id of ids) {
    const dom = ['productos', 'versiones', 'buzon-de-las-maquinas'].includes(id) ? id : `seccion-${id}`;
    assert.strictEqual((r.panelDe(dom) || { attrs: {} }).attrs.id, `pestana-${tab}`, `${id} va en ${tab}`);
  }
  assert.strictEqual(r.resumen.attrs.class, 'grid', 'el resumen va primero, fuera de las pestañas');
  assert.ok(r.tabs.every((t) => t.cuenta === ''), 'todo al día: ninguna pestaña marca pendientes');
});

test('Pestanas_MarcanLoPendiente — cada pestaña cuenta las secciones con algo para arreglar y las máquinas atrasadas', async () => {
  const secs = TODAS.map((id) => SEC(id, id === 'umbrales' ? { problems: [{ path: 'thresholds.x', message: 'mal' }] } : id === 'modelos' ? { estado: 'ilegible', motivo: 'roto' } : {}));
  const r = await pantallaConPestanas({ secciones: secs, extras: { versiones: [{ maquina: 'm1', estado: 'atrasada' }, { maquina: 'm2', estado: 'al_dia' }] } });
  const cuenta = Object.fromEntries(r.tabs.map((t) => [t.id, t.cuenta]));
  assert.deepStrictEqual(cuenta, { 'tab-quien': '', 'tab-repos': '', 'tab-modelos': '2', 'tab-merge': '', 'tab-credenciales': '', 'tab-avisos': '', 'tab-instalacion': '1' });
});

test('Pestanas_EnlaceDirectoAbreSuPestana — #seccion-… y #pestana-… abren la pestaña que corresponde', async () => {
  const secs = TODAS.map((id) => SEC(id));
  assert.deepStrictEqual((await pantallaConPestanas({ secciones: secs, hash: '#seccion-umbrales' })).visibles, ['pestana-modelos']);
  assert.deepStrictEqual((await pantallaConPestanas({ secciones: secs, hash: '#pestana-merge' })).visibles, ['pestana-merge']);
  // los enlaces guardados con las pestañas de antes abren la que hoy tiene lo suyo
  assert.deepStrictEqual((await pantallaConPestanas({ secciones: secs, hash: '#pestana-claude' })).visibles, ['pestana-modelos']);
  assert.deepStrictEqual((await pantallaConPestanas({ secciones: secs, hash: '#pestana-personas' })).visibles, ['pestana-quien']);
  assert.deepStrictEqual((await pantallaConPestanas({ secciones: secs, hash: '#versiones' })).visibles, ['pestana-instalacion']);
  assert.deepStrictEqual((await pantallaConPestanas({ secciones: secs, hash: '#nada' })).visibles, ['pestana-quien'], 'un ancla desconocida abre la primera');
  // una sección que el arnés sume y la pantalla no conozca se muestra igual, en la última pestaña
  const r = await pantallaConPestanas({ secciones: secs.concat(SEC('nueva')), hash: '#seccion-nueva' });
  assert.deepStrictEqual(r.visibles, ['pestana-instalacion']);
  assert.strictEqual(r.panelDe('seccion-nueva').attrs.id, 'pestana-instalacion');
});

test('Umbrales_VerdeDelLadoDelRojo_DichoLlano — el límite del verde no puede quedar del lado del rojo, y se dice sin nombres de claves', () => {
  const texto = (th) => ORG.formatJson({ thresholds: th });
  const menor = ORG.thresholdsParse(texto({ x: { direction: 'menor_es_mejor', ok_max: 3, bad_min: 1 } }));
  assert.strictEqual(menor.ok, false);
  assert.deepStrictEqual(menor.problems.map((p) => p.message), ['si es mejor más bajo, el límite del verde tiene que ser menor que el del rojo']);
  const mayor = ORG.thresholdsParse(texto({ x: { direction: 'mayor_es_mejor', ok_min: 0.5, bad_max: 0.5 } }));
  assert.deepStrictEqual(mayor.problems.map((p) => p.message), ['si es mejor más alto, el límite del verde tiene que ser mayor que el del rojo']);
  const mal = ORG.thresholdsParse(texto({ x: { direction: 'menor_es_mejor', ok_max: 1 } }));
  for (const p of mal.problems) assert.doesNotMatch(p.message, /ok_|bad_|direction|_es_mejor/, 'sin claves del archivo');
  assert.strictEqual(ORG.thresholdsParse(texto({ x: { direction: 'menor_es_mejor', ok_max: 0, bad_min: 1 } })).ok, true, 'en orden, pasa');
});

test('Mensajes_EnLlano_SinRutasNiClaves — la pantalla muestra dónde con los nombres de la pantalla y los mensajes que nombran claves, en palabras', async () => {
  const problems = [
    { path: 'site.mailbox.account', message: 'tiene que tener la forma de una cuenta de almacenamiento (3 a 24 minúsculas o números)', sinCampo: true },
    { path: 'people.machines.mac-1.person', message: 'clave desconocida', sinCampo: true },
    { path: 'models.ceiling', message: 'con techo obligatorio falta «ceiling»', sinCampo: true },
    { path: 'deployments.products.acme', message: 'tiene que declarar staging, production o los dos', sinCampo: true },
    { path: 'merge_suites.repos.0', message: 'tiene que traer rule o full_tests_pipeline (sin ninguno, la entrada no dice nada)', sinCampo: true },
  ];
  const r = await pantallaConPestanas({ secciones: TODAS.map((id) => SEC(id, id === 'sitio' ? { problems } : {})) });
  const textos = []; const walk = (n) => { if (n.textContent) textos.push(n.textContent); (n.hijos || []).forEach(walk); }; walk(r.panelDe('seccion-sitio'));
  const err = textos.filter((t) => / › /.test(t)).join('\n');
  assert.match(err, /el sitio › dónde dejan sus ejecuciones › cuenta: tiene que tener la forma de una cuenta/);
  assert.match(err, /personas › máquinas › «mac-1» › persona: el arnés no conoce este dato/);
  assert.match(err, /modelos › techo: con el techo obligatorio, falta elegir el modelo del techo/);
  assert.match(err, /despliegues › productos › «acme»: tiene que tener el paso de prueba, el de producción o los dos/);
  assert.match(err, /pruebas al mergear › repos › fila 1: tiene que decir la regla o el pipeline de las pruebas completas/);
  assert.doesNotMatch(err, /site\.|mailbox|merge_suites|full_tests_pipeline|staging|ceiling»/, 'ninguna clave del archivo a la vista');
});

// ── dónde corren las suites al mergear y los modelos de cada trabajo ──────────────────────
const GH = (repo) => ({ platform: 'github', org: 'acme', repo });
const TR_BASE = { version: 1, public: GH('harness'), profile: GH('profile'), operations: GH('ops') };
/** El espejo del buzón con máquinas que dieron noticias el día de la prueba, cada una con su versión del arnés. */
function buzonConMaquinas(maquinas = { 'mac-1': '2026.11.03.40' }) {
  const d = tmp('site-config-buzon-');
  for (const [m, version] of Object.entries(maquinas)) {
    fs.mkdirSync(path.join(d, m, 'registros'), { recursive: true });
    fs.writeFileSync(path.join(d, m, 'registros', 'place.json'), JSON.stringify({ day: HOY, install: { version } }));
  }
  return d;
}
const PERFIL_ENV = { SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: 't' };
const capa = (v) => ({ requires: { harness: `>= ${v}` } });
/** La pestaña con el perfil: `team-repos.json` y `team-layer.json` dados; `fn` recibe lo mismo que conPestana más `seccion(id)`. */
async function conPerfil({ repos = TR_BASE, layer = capa(ORG.MODELS_SINCE), lectores = {} } = {}, fn) {
  const ops = clon({ 'operations.json': opsBase() });
  const perfil = clon({ 'team-repos.json': repos, 'team-layer.json': layer });
  await conPestana({ fuentes: fuentesCon({ ops, perfil }), env: PERFIL_ENV, opciones: { lectores } }, async (ctx) => {
    const lead = await ctx.entrar(LEAD); const tok = await ctx.token(lead);
    const estado = async () => (await ctx.h.pedir('/api/config', { cookie: lead })).json;
    const seccion = async (id) => (await estado()).secciones.find((s) => s.id === id);
    const revisar = async (id, borrador) => (await ctx.escribir('/api/config/revisar', lead, tok, { seccion: id, borrador })).json;
    const proponer = async (id, texto) => { const s = await seccion(id); return (await ctx.escribir('/api/config/proponer', lead, tok, { seccion: id, texto, oid: s.oid })).json; };
    await fn({ ...ctx, lead, tok, estado, seccion, revisar, proponer });
  });
}
// sin la credencial de escritura del perfil, «Proponer» llega hasta ahí sólo si el archivo pasó el lector y el portón
const PASO_EL_PORTON = /sin identidad de escritura/;
const SUITES_OK = { merge_suites: { default: 'automatico', repos: [{ repo: GH('app'), rule: 'confiar-en-el-servidor', full_tests_pipeline: 'pruebas-completas' }] } };

test('7.28-T19 MergeSuites_SectionSavedOnlyThroughReader @story-7.28 @ac-12 — la sección en la pestaña; se propone sólo lo que acepta el lector', async () => {
  const s = ORG.seccionPorId('suites');
  assert.ok(s, 'hay una sección de las suites al mergear');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves], ['team-repos.json', 'perfil', 'team-repos.js', ['merge_suites']]);
  await conPerfil({ repos: { ...TR_BASE, ...SUITES_OK } }, async ({ seccion, revisar, proponer }) => {
    const v = await seccion('suites');
    assert.strictEqual(v.estado, 'cargado', JSON.stringify(v));
    assert.deepStrictEqual(v.borrador, SUITES_OK, 'la regla y las filas del archivo');
    const nuevo = { merge_suites: { default: 'siempre-en-la-maquina', repos: SUITES_OK.merge_suites.repos } };
    const ok = await revisar('suites', nuevo);
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
    assert.deepStrictEqual(JSON.parse(ok.texto), { ...TR_BASE, ...nuevo }, 'el resto del archivo igual');
    assert.match((await proponer('suites', ok.texto)).message, PASO_EL_PORTON);
    const malo = await revisar('suites', { merge_suites: { repos: [{ repo: GH('app'), rule: 'inventada' }] } });
    assert.strictEqual(malo.ok, false);
    assert.deepStrictEqual(malo.problems.map((p) => p.path), ['merge_suites.repos.0.rule']);
    assert.strictEqual(malo.texto, null);
    // y por «Proponer» directo, sin pasar por «Revisar»: el lector lo rechaza igual
    const directo = await proponer('suites', ORG.formatJson({ ...TR_BASE, merge_suites: { repos: [{ repo: GH('app'), rule: 'inventada' }] } }));
    assert.strictEqual(directo.ok, false); assert.match(directo.message, /merge_suites\.repos\.0\.rule/);
  });
  // un lector que no conoce la clave `merge_suites`: la sección no edita y lo dice
  const viejo = { ...TR, KEYS: TR.KEYS.filter((k) => k !== 'merge_suites' && k !== 'models') };
  await conPerfil({ lectores: { 'team-repos.js': viejo } }, async ({ seccion }) => {
    for (const id of ['suites', 'modelos']) {
      const v = await seccion(id);
      assert.strictEqual(v.estado, 'no_reader');
      assert.match(v.motivo, /todavía no sabe leer team-repos\.json → (merge_suites|models)/);
    }
    assert.strictEqual((await seccion('repos')).estado, 'cargado', 'la de los repos sigue editable');
  });
});

test('7.28-T20 MergeSuites_ProposalGatedBySince @story-7.28 @ac-12 — sin la versión que lee merge_suites, no se propone y se dice qué subir', async () => {
  assert.ok(ORG.versionAtLeast(ORG.MERGE_SUITES_SINCE, ORG.TEAM_REPOS_SINCE) && ORG.MERGE_SUITES_SINCE !== ORG.TEAM_REPOS_SINCE);
  const conSuites = { ...TR_BASE, ...SUITES_OK };
  const bajo = ORG.profileGateProblem(JSON.stringify(capa(ORG.TEAM_REPOS_SINCE)), conSuites);
  assert.match(bajo, /todavía no se puede proponer/);
  assert.match(bajo, /merge_suites/);
  assert.ok(bajo.includes(`>= ${ORG.MERGE_SUITES_SINCE}`), bajo);
  assert.strictEqual(ORG.profileGateProblem(JSON.stringify(capa(ORG.MERGE_SUITES_SINCE)), conSuites), null);
  assert.strictEqual(ORG.profileGateProblem(JSON.stringify(capa(ORG.TEAM_REPOS_SINCE)), TR_BASE), null, 'sin merge_suites, el portón de siempre');
  assert.strictEqual(ORG.profileGateProblem(JSON.stringify(capa(ORG.TEAM_REPOS_SINCE))), null, 'sin archivo, como antes');
  // por la pestaña: el mismo archivo, con cada versión del perfil
  for (const [v, espera] of [[ORG.TEAM_REPOS_SINCE, /todavía no se puede proponer.*merge_suites/], [ORG.MERGE_SUITES_SINCE, PASO_EL_PORTON]]) {
    await conPerfil({ layer: capa(v) }, async ({ revisar, proponer }) => {
      const r = await revisar('suites', SUITES_OK);
      assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
      assert.match((await proponer('suites', r.texto)).message, espera);
    });
  }
  await conPerfil({ layer: capa(ORG.TEAM_REPOS_SINCE) }, async ({ revisar, proponer }) => {
    const r = await revisar('repos', { ...TR_BASE, maintainers: GH('maint') });
    assert.match((await proponer('repos', r.texto)).message, PASO_EL_PORTON, 'sin merge_suites, los repos se proponen con la versión de siempre');
  });
  // el portón mira el archivo entero que se propone: editar los repos con merge_suites ya en el archivo también lo pide
  await conPerfil({ repos: { ...TR_BASE, ...SUITES_OK }, layer: capa(ORG.TEAM_REPOS_SINCE) }, async ({ revisar, proponer }) => {
    const r = await revisar('repos', { ...TR_BASE, ...SUITES_OK, maintainers: GH('maint') });
    assert.match((await proponer('repos', r.texto)).message, /todavía no se puede proponer.*merge_suites/);
  });
});

test('7.29-T22 Config_Modelos_SeccionPorLosDosTransportes @story-7.29 @ac-5 — «hoy: …» de los valores del árbol; se propone sólo lo válido', async () => {
  const s = ORG.seccionPorId('modelos');
  assert.ok(s, 'hay una sección de modelos');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves], ['team-repos.json', 'perfil', 'team-repos.js', ['models']]);
  const MOD = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'models.js'));
  assert.deepStrictEqual(ORG.modelosDeHoy(ROOT), MOD.DEFAULTS, 'los de hoy salen de models.js del árbol');
  assert.strictEqual(ORG.modelosDeHoy(tmp('site-config-sin-skill-')), null, 'un árbol sin el skill: no se inventan');
  assert.match(ORG.motivoDeHoy(tmp('site-config-sin-skill-')), /no trae los skills/);
  // un models.js que no carga no se confunde con uno que falta: el motivo lo dice
  const roto = tmp('site-config-models-roto-');
  fs.mkdirSync(path.join(roto, 'skills', 'x', 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(roto, 'skills', 'x', 'scripts', 'lib', 'models.js'), 'throw new Error("roto a propósito");\n');
  assert.strictEqual(ORG.modelosDeHoy(roto), null);
  assert.match(ORG.motivoDeHoy(roto), /no pude cargar skills\/x\/scripts\/lib\/models\.js \(roto a propósito\)/);
  // la pantalla dibuja el valor de hoy de cada trabajo con los que le da la vista (pantallaFalsa está más abajo), en la
  // columna «Por defecto» de su renglón
  const p = await pantallaFalsa([{ id: 'modelos', titulo: 'm', repo: 'perfil', estado: 'cargado', borrador: {}, problems: [], avisos: [], extras: { hoy: MOD.DEFAULTS } }]);
  const porDefecto = Object.fromEntries(p.todo(p.sec('modelos')).filter((n) => String(n.attrs.class || '').split(' ').includes('r'))
    .map((f) => [f.hijos[0].hijos.filter((x) => x.attrs.class !== 'glosa').map((x) => x.textContent).join(''), f.hijos[1].textContent]));
  // la columna habla en niveles: el valor de hoy, con el nombre de su nivel en el idioma de la página
  const enPantalla = (m) => require(path.join(ROOT, 'scripts', 'site', 'texts.js')).t('es', `pantalla.nivel.${MOD.levelOf(m)}`);
  assert.strictEqual(porDefecto['Primera vuelta'], enPantalla(MOD.DEFAULTS.reviewers), JSON.stringify(porDefecto));
  assert.strictEqual(porDefecto['Sesión, historia pesada'], enPantalla(MOD.DEFAULTS.session.heavy), JSON.stringify(porDefecto));
  // la sesión de una historia pesada dice opus (potente) de fábrica; fable (máximo) sólo si la organización lo declara
  assert.ok(porDefecto['Sesión, historia pesada'] === 'potente' && !Object.values(porDefecto).includes('máximo'), JSON.stringify(porDefecto));
  await conPerfil({}, async ({ seccion, revisar, proponer }) => {
    const v = await seccion('modelos');
    assert.strictEqual(v.estado, 'cargado', JSON.stringify(v));
    assert.deepStrictEqual(v.borrador, {}, 'sin models en el archivo');
    assert.strictEqual(v.extras.hoy.reviewers, 'sonnet');
    const ok = await revisar('modelos', { models: { reviewers: 'opus', helpers: 'haiku' } });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
    assert.match((await proponer('modelos', ok.texto)).message, PASO_EL_PORTON);
    const malo = await revisar('modelos', { models: { reviewers: 'Opus' } });
    assert.strictEqual(malo.ok, false);
    assert.deepStrictEqual(malo.problems.map((p) => p.path), ['models.reviewers']);
  });
});

test('7.29-T23 Config_Modelos_PortonDeVersion @story-7.29 @ac-5 — con varias claves nuevas, la versión mayor', async () => {
  assert.ok(ORG.versionAtLeast(ORG.MODELS_SINCE, ORG.MERGE_SUITES_SINCE) && ORG.MODELS_SINCE !== ORG.MERGE_SUITES_SINCE);
  const conModelos = { ...TR_BASE, models: { reviewers: 'opus' } };
  const g = (v, doc) => ORG.profileGateProblem(JSON.stringify(capa(v)), doc);
  const bajo = g(ORG.TEAM_REPOS_SINCE, conModelos);
  assert.match(bajo, /todavía no se puede proponer/); assert.match(bajo, /models/); assert.ok(bajo.includes(`>= ${ORG.MODELS_SINCE}`), bajo);
  assert.strictEqual(g(ORG.MODELS_SINCE, conModelos), null);
  assert.strictEqual(g(ORG.TEAM_REPOS_SINCE, TR_BASE), null);
  const ambas = g(ORG.MERGE_SUITES_SINCE, { ...conModelos, ...SUITES_OK });
  assert.ok(ambas && ambas.includes(`>= ${ORG.MODELS_SINCE}`), `exige la mayor: ${ambas}`);
  assert.strictEqual(g(ORG.MODELS_SINCE, { ...conModelos, ...SUITES_OK }), null);
  await conPerfil({ layer: capa(ORG.MERGE_SUITES_SINCE) }, async ({ revisar, proponer }) => {
    const r = await revisar('modelos', { models: { reviewers: 'opus' } });
    assert.match((await proponer('modelos', r.texto)).message, new RegExp(`todavía no se puede proponer.*>= ${ORG.MODELS_SINCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  });
});

test('T37 Modelos_ProblemaDeSeccion_NoSePropone @story-2.29 @ac-4 — el lector da ok con un modelo mal escrito; la pestaña no lo deja pasar', async () => {
  const roto = { ...TR_BASE, models: { reviewers: 'gpt' } };
  assert.strictEqual(TR.parse(ORG.formatJson(roto)).ok, true, 'el lector lo tolera (decisión 13 de la 7.29)');
  const r = ORG.revisar({ seccion: 'modelos', texto: ORG.formatJson(TR_BASE), borrador: { models: { reviewers: 'gpt' } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(r.ok, false); assert.deepStrictEqual(r.problems.map((p) => p.path), ['models.reviewers']); assert.strictEqual(r.texto, null);
  await conPerfil({ repos: roto }, async ({ seccion, revisar, proponer }) => {
    const v = await seccion('modelos');
    assert.deepStrictEqual(v.problems.map((p) => p.path), ['models.reviewers'], 'la vista muestra el problema del archivo');
    const directo = await proponer('modelos', ORG.formatJson({ ...roto, models: { reviewers: 'gpt', helpers: 'haiku' } }));
    assert.strictEqual(directo.ok, false); assert.match(directo.message, /models\.reviewers/);
    // la sección de los repos no toca models: con models roto en el archivo, se propone igual
    const rep = await revisar('repos', { ...roto, maintainers: GH('maint') });
    assert.strictEqual(rep.ok, true, JSON.stringify(rep.problems));
    assert.match((await proponer('repos', rep.texto)).message, PASO_EL_PORTON);
  });
});

// ── lo que la pantalla de las dos secciones (suites y modelos) tiene que aguantar ─────────────────
/** La pantalla real sobre un documento mínimo con eventos: `click(texto, seccion)` aprieta un botón; `pedidos` anota cada fetch. */
async function pantallaFalsa(secciones, respuestas = {}, idioma = 'es') {
  const creados = [];
  const nodo = (tag) => { const n = { tag, hijos: [], textContent: '', attrs: {}, on: {}, setAttribute(k, v) { n.attrs[k] = v; }, appendChild(c) { n.hijos.push(c); return c; }, addEventListener(e, f) { n.on[e] = f; }, replaceChildren(...cs) { n.hijos = cs; } }; creados.push(n); return n; };
  const app = nodo('div');
  const document = { querySelector: () => null, getElementById: (id) => (id === 'config-app' ? app : null), createElement: (t) => nodo(t) };
  const pedidos = [];
  const respuesta = { ok: true, secciones, proponer: {}, versiones: [], productos: [] };
  const fetch = (ruta, o) => { pedidos.push({ ruta, cuerpo: o && o.body ? JSON.parse(o.body) : null }); return Promise.resolve({ status: 200, json: () => Promise.resolve(ruta === '/api/config' ? respuesta : respuestas[ruta] ? respuestas[ruta](o && o.body ? JSON.parse(o.body) : null) : { ok: false, problems: [] }) }); };
  let error = null;
  try { new Function('document', 'fetch', ORG.pantalla(idioma))(document, fetch); } catch (e) { error = e; }
  const esperar = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  await esperar();
  const todo = (n) => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(n); return out; };
  const sec = (id) => creados.filter((n) => n.attrs.id === `seccion-${id}`).pop();
  const textoDe = (id) => (sec(id) ? todo(sec(id)).map((n) => n.textContent).join(' | ') : '');
  const click = async (texto, id) => { const b = todo(sec(id)).find((n) => n.tag === 'button' && n.textContent === texto); assert.ok(b, `hay «${texto}» en ${id}`); b.on.click({}); await esperar(); };
  return { error, sec, textoDe, todo, click, pedidos, app };
}
const seccionPerfil = (id, borrador, problems = []) => ({ id, titulo: id, repo: 'perfil', estado: 'cargado', soloLectura: false, motivo: null, borrador, problems, avisos: [], extras: id === 'modelos' ? { hoy: { reviewers: 'sonnet' } } : (id === 'aprobaciones' ? ORG.extrasDeAprobaciones(null, { lector: TC, approvals: borrador && borrador.approvals }) : undefined) });

test('T41 Pantalla_SuitesYModelos_TodoProblemaSeVe_YSeEditaComoTexto @story-2.29 @ac-4 (tanda C, pase adversarial) — ningún problema del lector queda sin dibujar', async () => {
  const pm = [['models.ceiling', 'un techo sin techo'], ['models.foo', 'clave desconocida foo'], ['models.session.huge', 'subclave huge'], ['models.adversarial', 'adversarial no es objeto']];
  const ps = [['merge_suites.foo', 'clave desconocida ms'], ['merge_suites.repos.0.extra', 'clave extra'], ['merge_suites.repos.1.repo', 'repo repetido']];
  const p = await pantallaFalsa([
    seccionPerfil('modelos', { models: { ceiling: 'opus', foo: 'x', session: { huge: 'opus' }, adversarial: 'opus' } }, pm.map(([path, message]) => ({ path, message }))),
    seccionPerfil('suites', { merge_suites: { foo: 1, repos: [{ repo: GH('x'), rule: 'automatico', extra: 1 }, { repo: GH('x'), rule: 'automatico' }] } }, ps.map(([path, message]) => ({ path, message }))),
  ]);
  assert.strictEqual(p.error, null);
  for (const [, m] of pm) assert.ok(p.textoDe('modelos').includes(m), `modelos muestra «${m}»`);
  for (const [, m] of ps) assert.ok(p.textoDe('suites').includes(m), `suites muestra «${m}»`);
  for (const id of ['modelos', 'suites']) assert.ok(p.todo(p.sec(id)).some((n) => n.tag === 'textarea'), `${id} se puede editar como texto (para sacar una clave que no tiene campo)`);
});

test('T42 Pantalla_SuitesMalFormado_NoCaeLaPestana @story-2.29 @ac-4 (tanda C, pase adversarial) — un merge_suites con otra forma se edita como texto', async () => {
  for (const ms of ['x', { repos: 'no' }, { repos: [null] }, null]) {
    const p = await pantallaFalsa([seccionPerfil('suites', { merge_suites: ms }, [{ path: 'merge_suites', message: 'forma rara' }]), seccionPerfil('modelos', { models: 'opus' }, [{ path: 'models', message: 'no es objeto' }])]);
    assert.strictEqual(p.error, null, JSON.stringify(ms));
    assert.ok(p.sec('suites') && p.sec('modelos'), `las dos secciones se dibujan con ${JSON.stringify(ms)}`);
    assert.ok(p.todo(p.sec('suites')).some((n) => n.tag === 'textarea'), 'como texto');
    assert.ok(p.textoDe('suites').includes('forma rara') && p.textoDe('modelos').includes('no es objeto'));
  }
});

test('T43 Pantalla_SuitesVacioDelArchivo_NoSeBorra @story-2.29 @ac-4 (tanda C, pase adversarial) — {} ya escrito no es lo mismo que la clave ausente', async () => {
  let p = await pantallaFalsa([seccionPerfil('suites', { merge_suites: {} })]);
  await p.click('Revisar cambios', 'suites');
  const ultimo = p.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop();
  assert.deepStrictEqual(ultimo.cuerpo.borrador, { merge_suites: {} }, 'el {} del archivo viaja tal cual');
  p = await pantallaFalsa([seccionPerfil('suites', {}), seccionPerfil('modelos', {})]);
  await p.click('Revisar cambios', 'suites');
  await p.click('Revisar cambios', 'modelos');
  const rev = p.pedidos.filter((x) => x.ruta === '/api/config/revisar');
  assert.deepStrictEqual(rev.map((x) => x.cuerpo.borrador), [{}, {}], 'sin la clave en el archivo, abrir la sección no la crea');
});

test('T44 Pedido_UnoPorArchivo @story-2.29 @ac-16 (tanda C, pase adversarial) — las secciones de un mismo archivo comparten el identificador de la rama', () => {
  const porArchivo = {};
  for (const s of ORG.SECCIONES) (porArchivo[s.archivo] = porArchivo[s.archivo] || new Set()).add(s.idCorto);
  for (const [archivo, ids] of Object.entries(porArchivo)) assert.strictEqual(ids.size, 1, `${archivo}: ${[...ids].join(', ')}`);
});

test('T45 Revisar_Repos_ReordenarModelsNoEsCambio @story-2.29 @ac-4 (tanda C, pase adversarial) — el orden de las claves no cuenta', () => {
  const actual = { ...TR_BASE, models: { reviewers: 'opux', helpers: 'haiku' } };
  const r = ORG.revisar({ seccion: 'repos', texto: ORG.formatJson(actual), borrador: { ...TR_BASE, maintainers: GH('m'), models: { helpers: 'haiku', reviewers: 'opux' } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
});

// ── la configuración del equipo, entera desde el sitio ───────────────────────────────────────────────
const TC = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
const PERFIL_TYCON = { __doc: 'perfil de juguete', ado: { org: 'https://dev.azure.com/acme' }, integrations: { clockify: true, engram: true, mailbox: true, codex: 'detect', nightly: true }, update: { channel: 'latest', apply: 'auto', skills_source: 'separate' }, packs: { default: 'all' }, install: { profile: 'full' } };
const CON_RESPUESTA = { ...PERFIL_TYCON, response: { language: 'es', style: 'executive', max_chars: 1300 } };
/** La pestaña con el perfil del equipo (`team-profile.json`) y, si se pide, más archivos en el clon del perfil. */
async function conEquipo({ profile = PERFIL_TYCON, layer = capa(ORG.RESPONSE_SINCE), ops = opsBase(), extra = {}, env = PERFIL_ENV, remotos = {} } = {}, fn) {
  const dirOps = clon({ 'operations.json': ops });
  const perfil = clon({ 'team-profile.json': profile, 'team-layer.json': layer, 'team-repos.json': TR_BASE, ...extra });
  await conPestana({ fuentes: fuentesCon({ ops: dirOps, perfil }), env, opciones: { remotos } }, async (ctx) => {
    const lead = await ctx.entrar(LEAD); const tok = await ctx.token(lead);
    const estado = async () => (await ctx.h.pedir('/api/config', { cookie: lead })).json;
    const seccion = async (id) => (await estado()).secciones.find((s) => s.id === id);
    const revisar = async (id, borrador) => (await ctx.escribir('/api/config/revisar', lead, tok, { seccion: id, borrador })).json;
    const proponer = async (id, texto) => { const s = await seccion(id); return (await ctx.escribir('/api/config/proponer', lead, tok, { seccion: id, texto, oid: s.oid })).json; };
    await fn({ ...ctx, lead, tok, estado, seccion, revisar, proponer });
  });
}

test('2.31-T1 ResponseSection_ShowsCurrentValueAndSource @story-2.31 @ac-1 — idioma, estilo y largo, con el valor vigente y de dónde sale', async () => {
  const s = ORG.seccionPorId('respuesta');
  assert.ok(s, 'hay una sección «Cómo contesta el agente»');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves], ['team-profile.json', 'perfil', 'harness-config', ['response']]);
  await conEquipo({ profile: CON_RESPUESTA }, async ({ seccion }) => {
    const v = await seccion('respuesta');
    assert.strictEqual(v.estado, 'cargado', JSON.stringify(v));
    assert.deepStrictEqual(v.borrador, { response: CON_RESPUESTA.response });
    assert.deepStrictEqual(v.extras.vigente, { language: 'es', style: 'executive', max_chars: 1300 });
    assert.deepStrictEqual(v.extras.origen, { language: 'perfil', style: 'perfil', max_chars: 'perfil' });
  });
  await conEquipo({}, async ({ seccion }) => {
    const v = await seccion('respuesta');
    // sin idioma declarado vale el de fábrica: el de la persona
    assert.deepStrictEqual(v.extras.vigente, { language: 'auto', style: 'neutral', max_chars: TC.TOPE_POR_ESTILO.neutral });
    assert.deepStrictEqual(v.extras.origen, { language: 'por defecto', style: 'por defecto', max_chars: 'del estilo' });
  });
  // la pantalla: los tres estilos con su línea, el idioma y el largo, y lo vigente dicho en llano
  const p = await pantallaFalsa([{ ...seccionPerfil('respuesta', { response: CON_RESPUESTA.response }), extras: { vigente: { language: 'es', style: 'executive', max_chars: 1300 }, origen: { language: 'perfil', style: 'perfil', max_chars: 'perfil' } } }]);
  assert.strictEqual(p.error, null);
  const opciones = p.todo(p.sec('respuesta')).filter((n) => n.tag === 'option').map((n) => n.attrs.value);
  for (const o of ['executive', 'detailed', 'neutral', 'es', 'en']) assert.ok(opciones.includes(o), `opción ${o}: ${opciones}`);
  assert.match(p.textoDe('respuesta'), /Hoy: ejecutivo · castellano · 1300 caracteres \(del perfil\)/);
});

test('T6 Sitio_OfreceAuto @story-8.149 @ac-5 — el idioma de las respuestas ofrece auto, es el de fábrica y se muestra con su texto', async () => {
  // la vista vigente de la pestaña: sin declarar, auto; declarado, el del perfil
  await conEquipo({}, async ({ seccion }) => {
    const v = await seccion('respuesta');
    assert.deepStrictEqual([v.extras.vigente.language, v.extras.origen.language], ['auto', 'por defecto']);
  });
  await conEquipo({ profile: { ...PERFIL_TYCON, response: { language: 'auto' } } }, async ({ seccion }) => {
    const v = await seccion('respuesta');
    assert.deepStrictEqual([v.extras.vigente.language, v.extras.origen.language], ['auto', 'perfil']);
  });
  // la pantalla, en los dos idiomas del sitio
  const textos = {
    es: { persona: 'el idioma de la persona', fabrica: 'el idioma de la persona (de fábrica)', castellano: /castellano/ },
    en: { persona: "the person's language", fabrica: "the person's language (default)", castellano: /Spanish/ },
  };
  for (const idioma of ['es', 'en']) {
    const t = textos[idioma];
    const p = await pantallaFalsa([{ ...seccionPerfil('respuesta', { response: {} }), extras: { vigente: { language: 'auto', style: 'neutral', max_chars: 2000 }, origen: { language: 'por defecto', style: 'por defecto', max_chars: 'del estilo' } } }], {}, idioma);
    assert.strictEqual(p.error, null);
    const opciones = p.todo(p.sec('respuesta')).filter((n) => n.tag === 'option');
    const de = (valor) => opciones.find((n) => n.attrs.value === valor);
    assert.ok(de('auto'), `${idioma}: ofrece auto (${opciones.map((n) => n.attrs.value)})`);
    assert.strictEqual(de('auto').textContent, t.persona, `${idioma}: auto con su texto`);
    // el rótulo de «sin declarar» ya no dice castellano: dice el de fábrica nuevo
    assert.strictEqual(de('').textContent, t.fabrica, `${idioma}: sin declarar`);
    assert.doesNotMatch(de('').textContent, t.castellano, `${idioma}: sin declarar ya no es castellano`);
    // el renglón «hoy» nombra auto con su texto, no el código suelto
    const hoy = p.todo(p.sec('respuesta')).map((n) => n.textContent).find((x) => x.includes(' · 2000'));
    assert.ok(hoy && hoy.includes(` · ${t.persona} · `), `${idioma}: renglón hoy con el texto de auto: ${hoy}`);
    assert.ok(!hoy.includes(' · auto · '), `${idioma}: sin el código suelto`);
  }
  // lo que el sitio y la portada cuentan del bloque de estilo dice la fábrica nueva, no castellano
  const efecto = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'install-effects.json'), 'utf8')).effects.find((e) => e.id === 'TYCON_BLOCK:response-style');
  assert.match(efecto.does, /sin elegir: [^)]*idioma en que le escribís\)/, efecto.does);
  assert.doesNotMatch(efecto.does, /sin elegir: [^)]*castellano/, efecto.does);
  assert.match(efecto.en.does, /by default: [^)]*language you write in\)/, efecto.en.does);
  assert.doesNotMatch(efecto.en.does, /by default: [^)]*Spanish/, efecto.en.does);
});

test('2.31-T2 ResponseSection_ProposesOnlyResponseKey_RestByteIdentical @story-2.31 @ac-2 — sólo cambia response; el archivo entero pasa el lector del perfil', async () => {
  const r = ORG.revisar({ seccion: 'respuesta', texto: ORG.formatJson(PERFIL_TYCON), borrador: { response: { language: 'en', style: 'detailed' } }, lectores: { 'harness-config': TC } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  assert.strictEqual(r.texto, ORG.formatJson({ ...PERFIL_TYCON, response: { language: 'en', style: 'detailed' } }), 'el resto del archivo, byte a byte');
  assert.strictEqual(TC.parse(r.texto).ok, true, 'pasa el lector en modo perfil');
  const malo = ORG.revisar({ seccion: 'respuesta', texto: ORG.formatJson(PERFIL_TYCON), borrador: { response: { style: 'fancy', max_chars: 50 } }, lectores: { 'harness-config': TC } });
  assert.strictEqual(malo.ok, false);
  assert.deepStrictEqual(malo.problems.map((p) => p.path).sort(), ['response.max_chars', 'response.style']);
  await conEquipo({}, async ({ revisar, proponer }) => {
    const ok = await revisar('respuesta', { response: { style: 'executive', max_chars: 1300 } });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
    assert.match((await proponer('respuesta', ok.texto)).message, PASO_EL_PORTON);
  });
});

test('2.31-T6 ResponseSection_OldLayerVersion_DoesNotPropose @story-2.31 @ac-5 — una capa que pide una versión anterior: se ve, no se propone, y se dice por qué', async () => {
  assert.ok(ORG.versionAtLeast(ORG.RESPONSE_SINCE, ORG.MODELS_SINCE) && ORG.RESPONSE_SINCE !== ORG.MODELS_SINCE);
  const viejo = JSON.stringify(capa(ORG.MODELS_SINCE));
  const bajo = ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: '2026.10.15.48', doc: CON_RESPUESTA });
  assert.match(bajo, /todavía no se puede proponer/); assert.match(bajo, /response/); assert.ok(bajo.includes(`>= ${ORG.RESPONSE_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.RESPONSE_SINCE)), versionImagen: '2026.10.15.48', doc: CON_RESPUESTA }), null);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: '2026.10.15.48', doc: PERFIL_TYCON }), null, 'sin response, cualquier versión lee el perfil');
  await conEquipo({ profile: CON_RESPUESTA, layer: capa(ORG.MODELS_SINCE) }, async ({ seccion, proponer }) => {
    const v = await seccion('respuesta');
    assert.strictEqual(v.soloLectura, true);
    assert.match(v.motivo, /todavía no se puede proponer.*response/);
    assert.deepStrictEqual(v.borrador, { response: CON_RESPUESTA.response }, 'los valores se muestran igual');
    assert.match((await proponer('respuesta', ORG.formatJson({ ...CON_RESPUESTA, response: { style: 'neutral' } }))).message, /todavía no se puede proponer/);
    // las otras secciones del perfil no dependen de response
    assert.notStrictEqual((await seccion('actualizacion')).soloLectura, true);
  });
});

test('2.31-T11 NewSections_ValidateWithMachineReader_RejectPersonalValues @story-2.31 @ac-10 @ac-11 @ac-12 @ac-13 @ac-16 — cada sección cambia sólo sus hojas y valida con el lector de la máquina', () => {
  const rev = (seccion, borrador) => ORG.revisar({ seccion, texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const cambio = (r, esperado) => { assert.strictEqual(r.ok, true, JSON.stringify(r.problems)); assert.strictEqual(r.texto, ORG.formatJson(esperado)); };
  // integraciones: las seis del equipo (CodeGraph incluido); Telegram no se edita acá (es de cada máquina)
  const integ = ORG.seccionPorId('integraciones');
  // la herramienta de horas y la llave vieja, para poder sacarla; las hojas de cada herramienta salen de sus manifiestos
  assert.deepStrictEqual(ORG.rutasDeHoras(), ['integrations.solidtime']);
  assert.deepStrictEqual(integ.rutas, ['integrations.timeTracking', 'integrations.notify', 'integrations.clockify', 'integrations.engram', 'integrations.mailbox', 'integrations.codex', 'integrations.nightly', 'integrations.codegraph']);
  cambio(rev('integraciones', { integrations: { clockify: false, engram: true, mailbox: true, codex: true, nightly: true, codegraph: true } }), { ...PERFIL_TYCON, integrations: { ...PERFIL_TYCON.integrations, clockify: false, codex: true, codegraph: true } });
  assert.deepStrictEqual(rev('integraciones', { integrations: { clockify: 'sí' } }).problems.map((p) => p.path), ['integrations.clockify']);
  // Azure DevOps: la organización; un correo ahí es un valor personal y lo rechaza el lector
  cambio(rev('ado', { ado: { org: 'https://dev.azure.com/otra' } }), { ...PERFIL_TYCON, ado: { org: 'https://dev.azure.com/otra' } });
  const personal = rev('ado', { ado: { org: 'alguien@acme.example' } });
  assert.strictEqual(personal.ok, false); assert.strictEqual(personal.texto, null);
  assert.match(personal.problems.map((p) => p.message).join(' '), /personal/);
  // actualización: canal y aplicación; lo demás de `update` queda
  cambio(rev('actualizacion', { update: { channel: 'stable', apply: 'ask' } }), { ...PERFIL_TYCON, update: { ...PERFIL_TYCON.update, channel: 'stable', apply: 'ask' } });
  assert.deepStrictEqual(rev('actualizacion', { update: { channel: 'nightly', apply: 'auto' } }).problems.map((p) => p.path), ['update.channel']);
  // instalación
  cambio(rev('instalacion', { install: { profile: 'minimal' } }), { ...PERFIL_TYCON, install: { profile: 'minimal' } });
  assert.deepStrictEqual(rev('instalacion', { install: { profile: 'medio' } }).problems.map((p) => p.path), ['install.profile']);
  for (const id of ['respuesta', 'integraciones', 'ado', 'actualizacion', 'instalacion']) {
    const s = ORG.seccionPorId(id);
    assert.deepStrictEqual([s.archivo, s.repo, s.lector], ['team-profile.json', 'perfil', 'harness-config'], id);
  }
});

test('2.31-T11b NewSections_InTheTab — vigente, ADO en GitHub, qué trae cada perfil de instalación', async () => {
  await conEquipo({}, async ({ seccion, revisar }) => {
    const ado = await seccion('ado');
    assert.strictEqual(ado.estado, 'cargado', JSON.stringify(ado));
    assert.match(ado.extras.proyecto, /ado-config\.yaml/);
    assert.match(ado.extras.pedidos, /work-items/);
    const inst = await seccion('instalacion');
    assert.ok(inst.extras.perfiles.minimal.length > 0 && inst.extras.perfiles.full.length > inst.extras.perfiles.minimal.length, 'lo que trae cada perfil, de install-effects.json');
    const r = await revisar('integraciones', { integrations: { ...PERFIL_TYCON.integrations, nightly: false } });
    assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  });
  await conEquipo({ remotos: { perfil: { platform: 'github', org: 'acme', repo: 'profile' } } }, async ({ seccion }) => {
    const ado = await seccion('ado');
    assert.strictEqual(ado.soloLectura, true);
    assert.match(ado.motivo, /el repo del perfil viva en GitHub/);
  });
});

test('2.31-T12 ThreadsToggle_ProposesOnlySiteMailboxThreads @story-2.31 @ac-14 @ac-15 — el interruptor cambia sólo site.mailbox.threads, por el camino de la 2.29', async () => {
  const s = ORG.seccionPorId('hilos');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.rutas], ['operations.json', 'operaciones', 'operations-config.js', ['site.mailbox.threads']]);
  assert.ok(ORG.ramaDePropuesta(s.idCorto).startsWith(`team-config/${s.idCorto}-`), 'la rama del pedido, como las de la 2.29');
  const conBuzon = opsBase({ site: { maintainers: [LEAD], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'corridas' }, refresh_minutes: 15 } });
  const r = ORG.revisar({ seccion: 'hilos', texto: ORG.formatJson(conBuzon), borrador: { site: { maintainers: ['otro@acme.example'], mailbox: { threads: true } } }, lectores: { 'operations-config.js': OPS } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  assert.strictEqual(r.texto, ORG.formatJson({ ...conBuzon, site: { ...conBuzon.site, mailbox: { ...conBuzon.site.mailbox, threads: true } } }), 'sólo la hoja del interruptor');
  await conEquipo({ ops: conBuzon }, async ({ seccion, revisar, proponer }) => {
    const v = await seccion('hilos');
    assert.strictEqual(v.estado, 'cargado', JSON.stringify(v));
    const ok = await revisar('hilos', { site: { mailbox: { threads: true } } });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
    assert.match((await proponer('hilos', ok.texto)).message, PASO_EL_PORTON);
  });
  // sin buzón configurado, el interruptor no tiene a qué aplicarse: se dice
  await conEquipo({}, async ({ seccion }) => {
    const v = await seccion('hilos');
    assert.strictEqual(v.soloLectura, true);
    assert.match(v.motivo, /depósito/);
  });
});

test('2.31-T13 ContentList_ReadOnly_NoEditAction @story-2.31 @ac-17 — lo que trae la organización, con ruta y enlace, sin editar', async () => {
  const extra = { 'skills/acme-skill/SKILL.md': '# skill\n', 'agents/acme-revisor.md': '# revisor\n', 'onboarding/step-0-mac.md': '# alta\n', 'packs/acme/pack.json': { name: 'acme' } };
  await conEquipo({ extra, env: { ...PERFIL_ENV, SITE_PROFILE_REPO: 'https://github.com/acme/profile.git' } }, async ({ estado }) => {
    const r = await estado();
    const c = r.contenido;
    assert.ok(Array.isArray(c), JSON.stringify(r).slice(0, 200));
    const rutas = c.map((x) => x.ruta);
    for (const rel of ['skills/acme-skill', 'agents/acme-revisor.md', 'onboarding/step-0-mac.md', 'packs/acme']) assert.ok(rutas.includes(rel), `${rel} en ${rutas}`);
    for (const x of c) assert.match(x.enlace, /^https:\/\/github\.com\/acme\/profile\//, x.ruta);
    assert.ok(c.every((x) => typeof x.tipo === 'string' && x.tipo));
  });
  const p = await pantallaFalsa([]);
  assert.strictEqual(p.error, null);
});

// ── lo que el sitio tiene que aguantar de la configuración del equipo ─────────────────────────────────────────────
test('2.31-T16 Proponer_SoloLasHojasDeLaSeccion @story-2.31 @ac-15 (pase adversarial) — al proponer, una sección con rutas no cambia otras hojas de su clave', async () => {
  const conBuzon = opsBase({ site: { maintainers: [LEAD, 'otro@acme.example'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'corridas' }, refresh_minutes: 15 } });
  await conEquipo({ ops: conBuzon }, async ({ revisar, proponer }) => {
    const ok = await revisar('hilos', { site: { mailbox: { threads: true } } });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
    assert.match((await proponer('hilos', ok.texto)).message, PASO_EL_PORTON, 'lo legítimo sigue pasando');
    const doc = JSON.parse(ok.texto); doc.site.maintainers = ['otro@acme.example']; doc.site.refresh_minutes = 30;
    const r = await proponer('hilos', ORG.formatJson(doc));
    assert.strictEqual(r.ok, false);
    assert.match(r.message, /site\.maintainers.*no es de esta sección/);
  });
  await conEquipo({}, async ({ revisar, proponer }) => {
    const ok = await revisar('actualizacion', { update: { channel: 'stable', apply: 'ask' } });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
    const doc = JSON.parse(ok.texto); doc.update.skills_source = 'unified';
    assert.match((await proponer('actualizacion', ORG.formatJson(doc))).message, /update\.skills_source.*no es de esta sección/);
    const ok2 = await revisar('integraciones', { integrations: { ...PERFIL_TYCON.integrations, nightly: false } });
    // las seis integraciones son de la sección (CodeGraph también): lo de otra clave del perfil, no
    const doc2 = JSON.parse(ok2.texto); doc2.ado = { org: 'https://dev.azure.com/otra' };
    assert.match((await proponer('integraciones', ORG.formatJson(doc2))).message, /ado.*no es de esta sección/);
  });
});

test('2.31-T16b Rutas_SacarLaUnicaHoja_NoDejaObjetoVacio @story-2.31 @ac-2 (vuelta 2) — sacar la única hoja de una clave no deja «{}» en el archivo', () => {
  const r = ORG.revisar({ seccion: 'instalacion', texto: ORG.formatJson(PERFIL_TYCON), borrador: {}, lectores: { 'harness-config': TC } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  const { install, ...sinInstall } = PERFIL_TYCON;
  assert.ok(install, 'el perfil de juguete trae install');
  assert.strictEqual(r.texto, ORG.formatJson(sinInstall), 'install, que sólo tenía profile, se va entero');
  // y la hoja de un objeto que tiene otras hojas sale sola
  const a = ORG.revisar({ seccion: 'actualizacion', texto: ORG.formatJson(PERFIL_TYCON), borrador: {}, lectores: { 'harness-config': TC } });
  assert.deepStrictEqual(JSON.parse(a.texto).update, { skills_source: 'separate' });
});

test('2.31-T17 ContentList_GroupedSkills @story-2.31 @ac-17 (pase adversarial) — las skills agrupadas de la capa también se listan', async () => {
  const extra = { 'skills/top/SKILL.md': '# a\n', 'skills/infra/s2/SKILL.md': '# b\n', 'skills/projects/acme/s1/SKILL.md': '# c\n', 'skills/notas.md': 'no es skill\n' };
  await conEquipo({ extra }, async ({ estado }) => {
    const rutas = (await estado()).contenido.filter((x) => x.tipo === 'skill').map((x) => x.ruta).sort();
    assert.deepStrictEqual(rutas, ['skills/infra/s2', 'skills/projects/acme/s1', 'skills/top']);
  });
});

test('2.31-T18 Gate_SoloLoQueCambia @story-2.31 @ac-5 (pase adversarial) — una lista de paquetes o un response ya escritos no frenan otra sección', () => {
  const viejo = JSON.stringify(capa(ORG.MODELS_SINCE));
  const sitio = '2026.10.20.1';   // la versión de este sitio, posterior a la que pide la capa: una lista la frena
  const conLista = { ...CON_RESPUESTA, packs: { default: ['acme'] } };
  const otro = { ...conLista, update: { ...conLista.update, channel: 'stable' } };
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: sitio, doc: otro, actual: conLista }), null, 'sin cambiar packs ni response, no se frena');
  assert.match(ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: sitio, doc: { ...otro, response: { style: 'neutral' } }, actual: conLista }), /response/);
  assert.match(ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: sitio, doc: { ...otro, packs: { default: ['acme', 'otro'] } }, actual: conLista }), /lista de paquetes/);
  assert.match(ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: sitio, doc: otro }), /lista de paquetes/, 'sin el archivo actual, todo lo que trae');
});

test('2.31-T21 Espera_SeccionConSuPorton @story-2.31 @story-7.20 — el plazo del aviso de espera se edita en team-repos.json, con el lector y la versión que lo leen', async () => {
  const s = ORG.seccionPorId('espera');
  assert.ok(s, 'hay una sección del aviso de espera');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['team-repos.json', 'perfil', 'team-repos.js', ['wait_notice'], 'repos']);
  assert.ok(ORG.versionAtLeast(ORG.WAIT_NOTICE_SINCE, ORG.MODELS_SINCE) && ORG.WAIT_NOTICE_SINCE !== ORG.MODELS_SINCE);
  const malo = ORG.revisar({ seccion: 'espera', texto: ORG.formatJson(TR_BASE), borrador: { wait_notice: { minutes: 0 } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(malo.ok, false);
  assert.deepStrictEqual(malo.problems.map((p) => p.path), ['wait_notice.minutes'], 'el lector da el problema aparte y la sección no lo propone');
  for (const [v, espera] of [[ORG.MODELS_SINCE, /todavía no se puede proponer.*wait_notice/], [ORG.WAIT_NOTICE_SINCE, PASO_EL_PORTON]]) {
    await conPerfil({ layer: capa(v) }, async ({ seccion, revisar, proponer }) => {
      assert.strictEqual((await seccion('espera')).estado, 'cargado');
      const r = await revisar('espera', { wait_notice: { minutes: 10 } });
      assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
      assert.deepStrictEqual(JSON.parse(r.texto), { ...TR_BASE, wait_notice: { minutes: 10 } }, 'el resto del archivo igual');
      assert.match((await proponer('espera', r.texto)).message, espera);
    });
  }
});

test('Espera_PlazoDelDueno_ConElMismoLectorYSuVersion — el plazo del dueño se edita en la misma sección, lo valida el lector y pide la versión que lo lee', async () => {
  // 🔴 rojo: el campo no está en la pantalla, un valor fuera de rango pasa, o se propone a una capa que no lo lee.
  const malo = ORG.revisar({ seccion: 'espera', texto: ORG.formatJson(TR_BASE), borrador: { wait_notice: { owner_minutes: 121 } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(malo.ok, false);
  assert.deepStrictEqual(malo.problems.map((p) => p.path), ['wait_notice.owner_minutes']);
  const bien = ORG.revisar({ seccion: 'espera', texto: ORG.formatJson(TR_BASE), borrador: { wait_notice: { minutes: 5, owner_minutes: 45 } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.ok(ORG.versionAtLeast(ORG.WAIT_NOTICE_OWNER_SINCE, ORG.WAIT_NOTICE_ENABLED_SINCE) && ORG.WAIT_NOTICE_OWNER_SINCE !== ORG.WAIT_NOTICE_ENABLED_SINCE);
  assert.strictEqual(ORG.versionQuePide({ wait_notice: { owner_minutes: 45 } }).version, ORG.WAIT_NOTICE_OWNER_SINCE);
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const idioma of ['es', 'en']) for (const k of ['pantalla.minutosHastaElDueno', 'pantalla.esperaDelDuenoDeFabrica', 'pantalla.minutosAlDueno']) assert.ok(textos.t(idioma, k) && textos.t(idioma, k) !== k, `${idioma} ${k}`);
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('espera', { repo: 'perfil', borrador: {} })] });
  const caja = r.creados.filter((n) => n.attrs.id === 'seccion-espera').pop();
  const out = []; const walk = (x) => { if (x.tag === 'input' && x.attrs['data-path'] === 'wait_notice.owner_minutes') out.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
  assert.strictEqual(out.length, 1, 'el campo del plazo del dueño está en la sección');
});

test('Espera_PlazoDeLaEsperaDeOtraSesion_ConElMismoLectorYSuVersion — el plazo del dueño para la espera de otra sesión se edita en la misma sección, lo valida el lector y pide la versión que lo lee', async () => {
  // 🔴 rojo: el campo no está en la pantalla, un valor fuera de rango pasa, o se propone a una capa que no lo lee.
  const malo = ORG.revisar({ seccion: 'espera', texto: ORG.formatJson(TR_BASE), borrador: { wait_notice: { peer_owner_minutes: TR.WAIT_NOTICE_PEER_MAX + 1 } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(malo.ok, false);
  assert.deepStrictEqual(malo.problems.map((p) => p.path), ['wait_notice.peer_owner_minutes']);
  const bien = ORG.revisar({ seccion: 'espera', texto: ORG.formatJson(TR_BASE), borrador: { wait_notice: { minutes: 5, peer_owner_minutes: 240 } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.ok(ORG.versionAtLeast(ORG.WAIT_NOTICE_PEER_SINCE, ORG.WAIT_NOTICE_OWNER_SINCE) && ORG.WAIT_NOTICE_PEER_SINCE !== ORG.WAIT_NOTICE_OWNER_SINCE);
  assert.strictEqual(ORG.versionQuePide({ wait_notice: { peer_owner_minutes: 240 } }).version, ORG.WAIT_NOTICE_PEER_SINCE);
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const idioma of ['es', 'en']) for (const k of ['pantalla.minutosHastaElDuenoOtraSesion', 'pantalla.esperaDeOtraSesionDeFabrica', 'pantalla.minutosAlDuenoOtraSesion']) assert.ok(textos.t(idioma, k) && textos.t(idioma, k) !== k, `${idioma} ${k}`);
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('espera', { repo: 'perfil', borrador: {} })] });
  const caja = r.creados.filter((n) => n.attrs.id === 'seccion-espera').pop();
  const out = []; const walk = (x) => { if (x.tag === 'input' && x.attrs['data-path'] === 'wait_notice.peer_owner_minutes') out.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
  assert.strictEqual(out.length, 1, 'el campo del plazo de la espera de otra sesión está en la sección');
});

test('T12 7.31-Cobertura_SeccionConSuPorton @story-7.31 @ac-11 @ac-12 — el umbral de cobertura se edita en team-repos.json, con el lector y la versión que lo leen', async () => {
  // 🔴 rojo: la sección no existe, se propone con una capa que no la sabe leer, o cambia otra cosa del archivo.
  const s = ORG.seccionPorId('cobertura');
  assert.ok(s, 'hay una sección de la cobertura de las pruebas');
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['Cobertura de las pruebas', 'team-repos.json', 'perfil', 'team-repos.js', ['coverage'], 'repos']);
  assert.ok(ORG.versionAtLeast(ORG.COVERAGE_SINCE, ORG.WAIT_NOTICE_SINCE) && ORG.COVERAGE_SINCE !== ORG.WAIT_NOTICE_SINCE);
  const malo = ORG.revisar({ seccion: 'cobertura', texto: ORG.formatJson(TR_BASE), borrador: { coverage: { min_touched_lines_pct: 0 } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(malo.ok, false);
  assert.deepStrictEqual(malo.problems.map((p) => p.path), ['coverage.min_touched_lines_pct'], 'el lector da el problema y la sección no lo propone');
  for (const [v, espera] of [[ORG.WAIT_NOTICE_SINCE, /todavía no se puede proponer.*coverage/], [ORG.COVERAGE_SINCE, PASO_EL_PORTON]]) {
    await conPerfil({ layer: capa(v) }, async ({ seccion, revisar, proponer }) => {
      assert.strictEqual((await seccion('cobertura')).estado, 'cargado');
      const r = await revisar('cobertura', { coverage: { min_touched_lines_pct: 80 } });
      assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
      assert.deepStrictEqual(JSON.parse(r.texto), { ...TR_BASE, coverage: { min_touched_lines_pct: 80 } }, 'el resto del archivo igual');
      assert.match((await proponer('cobertura', r.texto)).message, espera);
    });
  }
});

test('T13 7.31-Cobertura_EnSuBloque @story-7.31 @ac-11 — la sección va en «Reglas de merge»', async () => {
  // 🔴 rojo: la sección en otra pestaña, o fuera de su lugar.
  const r = await pantallaConPestanas({ secciones: [...TODAS, 'cobertura'].map((id) => SEC(id)) });
  const panel = r.panelDe('seccion-cobertura');
  assert.strictEqual((panel || { attrs: {} }).attrs.id, 'pestana-merge');
  const orden = []; const walk = (x) => { if (/^seccion-/.test(x.attrs.id || '')) orden.push(x.attrs.id); (x.hijos || []).forEach(walk); }; walk(panel);
  assert.deepStrictEqual(orden.slice(orden.indexOf('seccion-suites'), orden.indexOf('seccion-suites') + 2), ['seccion-suites', 'seccion-cobertura']);
});

test('T12 …el campo de la sección: un número entero va como número, vacío saca la clave, un texto llega tal cual al lector @story-7.31 @ac-11', async () => {
  // 🔴 rojo: «abc» se convierte en NaN (el archivo escribe null y el aviso dice «es null» en vez de qué corregir), o un
  // campo vaciado deja `coverage: {}` en el archivo.
  const sec = SEC('cobertura', { repo: 'perfil', borrador: {} });
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), sec] });
  // los nodos actuales (la pantalla vuelve a dibujar después de cada revisión)
  const enLaSeccion = (pred) => {
    const caja = r.creados.filter((n) => n.attrs.id === 'seccion-cobertura').pop();
    const out = []; const walk = (x) => { if (pred(x)) out.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
    return out.pop();
  };
  const escribir = (v) => enLaSeccion((n) => n.tag === 'input' && n.attrs['data-path'] === 'coverage.min_touched_lines_pct').on.input({ target: { value: v } });
  const revisarCon = async (v) => {
    escribir(v);
    enLaSeccion((n) => n.tag === 'button' && n.textContent === 'Revisar cambios').on.click();
    for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x));
    return r.llamadas.filter((l) => /revisar/.test(l.ruta)).pop().cuerpo.borrador;
  };
  assert.deepStrictEqual((await revisarCon('80')).coverage, { min_touched_lines_pct: 80 });
  const conTexto = await revisarCon('abc');
  assert.deepStrictEqual(conTexto.coverage, { min_touched_lines_pct: 'abc' }, 'el texto llega al lector, que dice «es "abc"»');
  const malo = ORG.revisar({ seccion: 'cobertura', texto: ORG.formatJson(TR_BASE), borrador: conTexto, lectores: { 'team-repos.js': TR } });
  assert.match(malo.problems[0].message, /porcentaje entero, de 1 a 100 \(es "abc"\)/);
  assert.strictEqual((await revisarCon('')).coverage, undefined, 'vacío: sin la clave, el de siempre (75)');
});

test('Review_MaxRounds_EditableOnSite @story-7.37 @ac-4 — el tope de vueltas de revisores se edita en team-repos.json, con su campo y su validación', async () => {
  // 🔴 rojo: la sección no existe, no tiene su campo, o un valor fuera de 1 a 6 / un prefijo inválido pasa sin motivo.
  const s = ORG.seccionPorId('revision');
  assert.ok(s, 'hay una sección de las vueltas de revisores');
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['Vueltas de revisores', 'team-repos.json', 'perfil', 'team-repos.js', ['review'], 'repos']);
  assert.ok(ORG.versionAtLeast(ORG.REVIEW_SINCE, ORG.COVERAGE_SINCE) && ORG.REVIEW_SINCE !== ORG.COVERAGE_SINCE);
  const rev = (review) => ORG.revisar({ seccion: 'revision', texto: ORG.formatJson(TR_BASE), borrador: { review }, lectores: { 'team-repos.js': TR } });
  const bien = rev({ max_rounds: 3, blocking_prefixes: ['PAGOS', 'SIGNALR-C'] });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.deepStrictEqual(JSON.parse(bien.texto), { ...TR_BASE, review: { max_rounds: 3, blocking_prefixes: ['PAGOS', 'SIGNALR-C'] } }, 'el resto del archivo igual');
  for (const n of [0, 7, 2.5, '3']) {
    const malo = rev({ max_rounds: n });
    assert.strictEqual(malo.ok, false, `max_rounds ${JSON.stringify(n)}`);
    assert.deepStrictEqual(malo.problems.map((p) => p.path), ['review.max_rounds']);
    assert.match(malo.problems[0].message, /de 1 a 6/);
  }
  for (const [lista, ruta] of [[['pagos'], 'review.blocking_prefixes.0'], [['SEC', 'A B'], 'review.blocking_prefixes.1'], [['SEC', 'SEC'], 'review.blocking_prefixes.1'], [[''], 'review.blocking_prefixes.0']]) {
    const malo = rev({ blocking_prefixes: lista });
    assert.strictEqual(malo.ok, false, JSON.stringify(lista));
    assert.deepStrictEqual(malo.problems.map((p) => p.path), [ruta]);
  }
  // el campo está en la pantalla, dentro de «Reglas de merge»
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('revision', { repo: 'perfil', borrador: {} })] });
  const caja = r.creados.filter((n) => n.attrs.id === 'seccion-revision').pop();
  const hallados = []; const walk = (x) => { if (x.tag === 'input' && x.attrs['data-path'] === 'review.max_rounds') hallados.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
  assert.strictEqual(hallados.length, 1, 'la sección trae el campo del tope');
  assert.strictEqual(r.panelDe('seccion-revision').attrs.id, 'pestana-merge');
});

test('T12 …la clase: ningún campo numérico de la pantalla convierte un texto en null @story-7.31 @ac-11', () => {
  // 🔴 rojo: un campo que hace `Number(v)` manda NaN, el archivo escribe null y el aviso dice «es null» en vez de qué corregir.
  const fuente = ORG.pantalla();
  // toda conversión a número de la pantalla, salvo la de numOTexto, la de una ruta («fila N») y el id de un pipeline
  const conversiones = fuente.split('\n').filter((l) => /\bNumber\(|parseInt\(|parseFloat\(|[=:(,]\s*\+\s*(v|e\.target)\b/.test(l))
    .filter((l) => !/function numOTexto|Number\(p\) \+ 1|full_tests_pipeline/.test(l));
  assert.deepStrictEqual(conversiones, [], 'los campos numéricos pasan por numOTexto');
  const numOTexto = new Function(`${fuente.match(/function numOTexto\([^)]*\)\s*\{[^}]*\}/)[0]}; return numOTexto;`)();
  assert.deepStrictEqual([numOTexto('80'), numOTexto(' 7 '), numOTexto('0.5'), numOTexto('abc'), numOTexto('8 0')], [80, 7, 0.5, 'abc', '8 0']);
});

test('2.31-T13b ContentList_Screen_NoButtons — la tabla de lo que trae la organización no tiene botones', async () => {
  const creados = [];
  const nodo = (tag) => { const n = { tag, hijos: [], textContent: '', attrs: {}, on: {}, setAttribute(k, v) { n.attrs[k] = v; }, appendChild(ch) { n.hijos.push(ch); return ch; }, addEventListener(e, f) { n.on[e] = f; }, replaceChildren(...cs) { n.hijos = cs; } }; creados.push(n); return n; };
  const app = nodo('div');
  const document = { querySelector: () => null, getElementById: (id) => (id === 'config-app' ? app : null), createElement: (t) => nodo(t) };
  const respuesta = { ok: true, secciones: [], proponer: {}, versiones: [], productos: [], contenido: [{ tipo: 'skill', ruta: 'skills/acme-skill', enlace: 'https://github.com/acme/profile/tree/main/skills/acme-skill' }] };
  const fetch = (ruta) => Promise.resolve({ status: 200, json: () => Promise.resolve(ruta === '/api/config' ? respuesta : { ok: false }) });
  new Function('document', 'fetch', ORG.pantalla())(document, fetch);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const tabla = creados.filter((n) => n.attrs.id === 'contenido').pop();
  assert.ok(tabla, 'la tabla «Lo que trae la organización»');
  const todo = []; const walk = (x) => { todo.push(x); x.hijos.forEach(walk); }; walk(tabla);
  assert.ok(todo.some((n) => n.textContent === 'skills/acme-skill'), 'la ruta');
  assert.ok(todo.some((n) => n.tag === 'a' && n.attrs.href === respuesta.contenido[0].enlace), 'el enlace al archivo');
  assert.ok(!todo.some((n) => n.tag === 'button' || n.tag === 'input' || n.tag === 'select' || n.tag === 'textarea'), 'sin nada para editar');
});

// Navegar no vuelve a armar nada: abrir Configuración otra vez no lee cada sección ni
// le pregunta de nuevo a la plataforma si se puede proponer; eso se rearma cuando se refrescan los datos de fondo, cuando
// pasan 15 minutos o cuando alguien propone un cambio.
// Sin esto, cada apertura hace 2 consultas por archivo a la plataforma (12 en total, de 2 a 7 s).
test('Navegar_LoArmadoSeGuarda_HastaElRefrescoDeFondo', async () => {
  let consultas = 0;
  const fetch = async () => { consultas += 1; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  let reloj = AHORA;
  const remotos = { operaciones: { platform: 'github', org: 'acme', repo: 'ops', web: 'https://github.example/acme/ops' } };
  // el dev tiene una máquina a su nombre: entra al sitio como persona, no como alguien sin rol
  const fuentes = fuentesCon({ ops: clon({ 'operations.json': opsBase() }), config: opsBase({ people: { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } }) });
  await conPestana({ fuentes, env: { SITE_OPERATIONS_WRITE_TOKEN: ESCRITURA }, opciones: { fetch, remotos, urlBase: { github: 'http://127.0.0.1:9' }, ahora: () => reloj } }, async ({ h, entrar }) => {
    const lead = await entrar(LEAD);
    const a = await h.pedir('/api/config', { cookie: lead });
    assert.strictEqual(a.status, 200);
    const primeras = consultas;
    assert.ok(primeras > 0, 'la primera apertura pregunta a la plataforma');
    const b = await h.pedir('/api/config', { cookie: lead });
    assert.strictEqual(consultas, primeras, 'abrirla otra vez no pregunta de nuevo');
    assert.strictEqual(b.texto, a.texto);
    // lo guardado es sólo para quien mantiene: con la pestaña ya armada, un dev sigue recibiendo 403 y nada más
    const dev = await entrar(DEV);
    for (const ruta of ['/api/config', '/configuracion']) {
      const r = await h.pedir(ruta, { cookie: dev });
      assert.strictEqual(r.status, 403, ruta);
      assert.ok(!r.texto.includes('operations.json') && !r.texto.includes('"secciones"'), `${ruta}: sin datos`);
    }
    // los datos de fondo se refrescan: el modelo llega como un objeto nuevo
    fuentes.st.modelo = { ...fuentes.st.modelo };
    await h.pedir('/api/config', { cookie: lead });
    assert.strictEqual(consultas, primeras * 2, 'datos de fondo nuevos: se arma de nuevo');
    reloj += 15 * 60 * 1000;
    await h.pedir('/api/config', { cookie: lead });
    assert.strictEqual(consultas, primeras * 3, 'pasados 15 minutos, también');
  });
});

// ── el perfil de instalación, por tema ─────────────────────────────────────────────────────────────────────────────
test('Perfil_LoQueApuntaElArchivo_ExisteEnElSitio — cada sección y pestaña que nombra install-effects.json es una de verdad', () => {
  const efectos = JSON.parse(texto('scripts/setup/install-effects.json')).effects;
  const secciones = ORG.SECCIONES.map((s) => s.id);
  const pestanas = [...pantallaEnCastellano().matchAll(/\['([a-z]+)', '[^']+', \[[^\]]*\], \[[^\]]*\]\]/g)].map((m) => m[1]);
  assert.deepStrictEqual(pestanas, ['quien', 'repos', 'modelos', 'merge', 'credenciales', 'avisos', 'instalacion'], 'las pestañas, leídas de la pantalla');
  for (const e of efectos) {
    if (e.site_section) assert.ok(secciones.includes(e.site_section), `${e.title}: la sección ${e.site_section}`);
    if (e.site_pending) assert.ok(pestanas.includes(e.site_pending), `${e.title}: la pestaña ${e.site_pending}`);
    assert.doesNotMatch(e.does, /de fábrica: prendido/, `${e.title}: sin la frase que no dice si viene prendido`);
  }
});

test('Perfil_PorTema_ElMinimoYLoQueSumaElCompleto — grupos con su cuenta, una línea por cosa y dónde se cambia', async () => {
  const f = (title, group, extra = {}) => ({ title, group, does: `${title}, en detalle.`, default: 'on', when: 'always', switch: null, site_section: null, site_pending: null, ...extra });
  const frenos = f('Frena comandos destructivos', 'safety', { switch: 'TYCON_SAFETY_GUARD=0', site_pending: 'merge' });
  const reloj = f('Propone abrir el timer', 'time', { when: 'integration:clockify', site_section: 'integraciones' });
  const sesion = f('Frena git si otra sesión usa la copia', 'safety', { default: 'off', switch: 'TYCON_SESSION_GUARD=1 lo prende' });
  const arranque = f('Guarda una copia del arranque', 'install');
  const sec = seccionPerfil('instalacion', {});
  sec.extras = { perfiles: { minimal: [frenos, reloj], full: [frenos, reloj, sesion, arranque], motivo: null } };
  const p = await pantallaFalsa([sec]);
  assert.strictEqual(p.error, null);
  const t = p.textoDe('instalacion');
  assert.match(t, /Ver las 2 piezas del mínimo/);
  assert.match(t, /Ver las 2 piezas que agrega el completo/, 'el completo no repite lo del mínimo');
  assert.match(t, /El completo tiene 4 piezas; con el mínimo te quedás sin 2 de ellas/, 'cuánto se pierde, a la vista');
  const grupos = p.todo(p.sec('instalacion')).filter((n) => n.tag === 'details' && n.attrs.class === 'grupo').map((d) => d.hijos[0].textContent);
  assert.deepStrictEqual(grupos, ['Frenos de seguridad (1)', 'Registro de tiempo (1)', 'Frenos de seguridad (1)', 'Instalación y actualización (1)'], 'por grupo, con su cuenta');
  assert.ok(p.todo(p.sec('instalacion')).filter((n) => n.tag === 'details' && n.attrs.class === 'grupo').every((d) => !d.attrs.open), 'cerrados');
  assert.match(t, /Viene con su integración\. Se cambia en Configuración → Credenciales → Integraciones\./, 'lo de la organización, en su sección');
  assert.match(t, /Viene prendido\. Sólo en tu máquina, con TYCON_SAFETY_GUARD=0\. Pendiente: que se pueda cambiar desde Configuración → Reglas de merge\./);
  assert.match(t, /Viene apagado\. Sólo en tu máquina, con TYCON_SESSION_GUARD=1 lo prende\./);
  assert.match(t, /Viene prendido\. Es parte del arnés: no se apaga\./);
  const titulos = p.todo(p.sec('instalacion')).filter((n) => n.tag === 'summary').map((n) => n.textContent);
  assert.ok(titulos.includes('Frena comandos destructivos') && titulos.every((x) => !/TYCON_/.test(x)), 'la línea de cada cosa, sin variables');
});
// ── los nombres en lugar de los números ────────────────────────────────────────────────────────────────────────────
const AZ = (org, project, repo) => ({ platform: 'azure', org, project, repo });

test('Nombres_PipelinesDelProyecto_SinPermisoYConLista — la lista sale por nombre, ordenada; sin el permiso se dice cuál falta', async () => {
  const RP = require(path.join(ROOT, 'scripts', 'lib', 'repo-proposal.js'));
  const urls = [];
  const resp = (status, doc) => async (url) => { urls.push(String(url)); return new Response(JSON.stringify(doc || {}), { status }); };
  const sin = await RP.pipelinesDelProyecto({ org: 'acme', project: 'Ventas', token: null, fetch: resp(200) });
  assert.deepStrictEqual([sin.ok, sin.codigo], [false, 'sin_permiso']);
  assert.match(sin.message, /falta su permiso de lectura de pipelines \(SITE_PIPELINES_TOKEN\)/);
  assert.deepStrictEqual(urls, [], 'sin credencial no se pregunta nada');
  const ok = await RP.pipelinesDelProyecto({ org: 'acme', project: 'Ventas', token: 't', urlBase: { azure: 'http://az.example' }, fetch: resp(200, { value: [{ id: 9, name: 'Ventas-Frontend-CI', folder: '\\' }, { id: 123, name: 'Ventas-Backend-CI', folder: '\\CI' }, { id: 'x', name: 'roto' }] }) });
  assert.deepStrictEqual(ok, { ok: true, pipelines: [{ id: 123, nombre: 'Ventas-Backend-CI', carpeta: 'CI' }, { id: 9, nombre: 'Ventas-Frontend-CI', carpeta: null }] });
  assert.match(urls[0], /^http:\/\/az\.example\/acme\/Ventas\/_apis\/pipelines\?/);
  assert.strictEqual((await RP.pipelinesDelProyecto({ org: 'acme', project: 'Ventas', token: 't', fetch: resp(403) })).codigo, 'sin_permiso', 'un permiso que no alcanza también lo dice');
  assert.strictEqual((await RP.pipelinesDelProyecto({ org: 'acme', project: 'Nada', token: 't', fetch: resp(404) })).codigo, 'no_reconozco');
  for (const project of ['', '..', 'a/b', 'a?b']) assert.strictEqual((await RP.pipelinesDelProyecto({ org: 'acme', project, token: 't', fetch: resp(200) })).codigo, 'no_reconozco', JSON.stringify(project));
});

test('Nombres_PruebasAlMergear_ElPipelineSeEligePorNombre_YSeGuardaElNumero — sin la lista, el número a mano con el motivo', async () => {
  const pipes = { ok: true, pipelines: [{ id: 123, nombre: 'Ventas-Backend-CI', carpeta: null }, { id: 9, nombre: 'Ventas-Frontend-CI', carpeta: null }] };
  const conLista = await pantallaFalsa([seccionPerfil('suites', { merge_suites: { repos: [{ repo: AZ('acme', 'Ventas', 'backend'), full_tests_pipeline: 123 }] } })], { '/api/config/pipelines': () => pipes });
  assert.strictEqual(conLista.error, null);
  // el renglón cerrado ya dice el pipeline por su nombre; los campos se abren con ✎
  assert.strictEqual(conLista.todo(conLista.sec('suites')).find((n) => String(n.attrs.class || '').split(' ').includes('pc')).textContent, 'Ventas-Backend-CI', 'cerrado, por nombre');
  conLista.todo(conLista.sec('suites')).find((n) => n.tag === 'button' && n.textContent === '✎').on.click({});
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(conLista.pedidos.filter((x) => x.ruta === '/api/config/pipelines').map((x) => x.cuerpo), [{ org: 'acme', project: 'Ventas' }], 'una sola vez por proyecto');
  const sel = conLista.todo(conLista.sec('suites')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'merge_suites.repos.0.full_tests_pipeline');
  assert.ok(sel, 'el pipeline se elige de una lista');
  assert.strictEqual(sel.value, '123');
  assert.deepStrictEqual(sel.hijos.map((o) => o.textContent), ['ninguno', 'Ventas-Backend-CI', 'Ventas-Frontend-CI'], 'por nombre, no por número');
  // sin permiso: el número a mano y por qué
  const sinPermiso = { ok: false, codigo: 'sin_permiso', message: 'el sitio no puede leer los pipelines: falta su permiso de lectura de pipelines (SITE_PIPELINES_TOKEN). Mientras tanto, escribí el número del pipeline' };
  const sinLista = await pantallaFalsa([seccionPerfil('suites', { merge_suites: { repos: [{ repo: AZ('acme', 'Ventas', 'backend'), full_tests_pipeline: 123 }] } })], { '/api/config/pipelines': () => sinPermiso });
  sinLista.todo(sinLista.sec('suites')).find((n) => n.tag === 'button' && n.textContent === '✎').on.click({});
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const inp =sinLista.todo(sinLista.sec('suites')).find((n) => n.tag === 'input' && n.attrs['data-path'] === 'merge_suites.repos.0.full_tests_pipeline');
  assert.ok(inp, 'a mano');
  assert.strictEqual(inp.attrs.value, '123');
  assert.match(sinLista.textoDe('suites'), /falta su permiso de lectura de pipelines/);
});

test('Nombres_Despliegues_LosPasosConSuNombre — lo guardado dice el nombre del paso, no su identificador', async () => {
  const sec = { id: 'despliegues', titulo: 'despliegues', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], extras: { plataforma: 'azure', org: 'acme', proyecto: 'Ops' },
    borrador: { deployments: { provider: 'azure', products: { ventas: { staging: [{ pipeline: 'Ventas/Ventas-CD', stages: ['deploy_stg'] }], production: [{ pipeline: 'Ventas/Ventas-CD', stages: ['deploy_prod'] }] } } } } };
  const p = await pantallaFalsa([sec], { '/api/config/pasos': () => ({ ok: true, nombres: { deploy_stg: 'Desplegar a prueba', deploy_prod: 'Desplegar a producción' } }), '/api/config/pipelines': () => ({ ok: true, pipelines: [{ id: 41, nombre: 'Ventas-CD', carpeta: null }] }) });
  const t = p.textoDe('despliegues');
  assert.match(t, /Desplegar a prueba \(pipeline Ventas-CD\)/);
  assert.match(t, /Desplegar a producción \(pipeline Ventas-CD\)/);
  assert.doesNotMatch(t.replace(/Escribirlo a mano[\s\S]*/, ''), /deploy_stg/);
  assert.ok(p.todo(p.sec('despliegues')).some((n) => n.tag === 'select' && n.hijos.some((o) => o.textContent === 'Ventas-CD')), 'el pipeline para agregar, de la lista');
});

test('Nombres_PaquetesModelosBuzonParidad_SinClavesDelArchivo — casillas, filas por revisor, servicio y qué se compara, en palabras', async () => {
  const paquetes = { id: 'paquetes', titulo: 'Paquetes', repo: 'perfil', estado: 'cargado', soloLectura: false, problems: [], avisos: [], borrador: { packs: { default: ['ventas'] } }, extras: { instalados: ['ventas', 'compras'], activos: ['ventas'] } };
  const modelos = seccionPerfil('modelos', { models: { reviewer: { 'acme-silent-failure-hunter': 'opus' } } });
  modelos.extras = { hoy: null, motivoHoy: 'x', revisores: ['acme-silent-failure-hunter', 'acme-story-validator'] };
  const sitio = { id: 'sitio', titulo: 'sitio', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], borrador: { site: { mailbox: { provider: 'azure-blob' } } }, extras: { servicios: ['azure-blob'] } };
  const paridad = { id: 'paridad', titulo: 'paridad', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], borrador: {}, vista: { texto: 'ok', productos: [], declaradas: [], definicion: { rasgos: [{ id: 'lint-en-ci', que: 'corre el lint en la integración' }] } } };
  const p = await pantallaFalsa([paquetes, modelos, sitio, paridad]);
  assert.strictEqual(p.error, null);
  const cajas = p.todo(p.sec('paquetes')).filter((n) => n.tag === 'input' && n.attrs.type === 'checkbox');
  assert.deepStrictEqual(cajas.map((c) => [c.attrs['aria-label'], Boolean(c.checked)]), [['ventas', true], ['compras', false]]);
  assert.doesNotMatch(p.textoDe('paquetes'), /packs\.default|all, none/);
  const tm = p.textoDe('modelos');
  assert.match(tm, /Fallas que pasan en silencio/, 'el revisor con su nombre llano');
  assert.ok(p.todo(p.sec('modelos')).some((n) => n.tag === 'small' && n.attrs.class === 'glosa' && n.textContent === 'acme-silent-failure-hunter'), 'el nombre técnico, chico, debajo');
  // la pantalla dice «historia» en castellano
  assert.ok(p.todo(p.sec('modelos')).some((n) => n.tag === 'span' && n.textContent === 'Que la historia esté completa antes de empezar'), 'y los demás, en su renglón');
  assert.ok(!p.todo(p.sec('modelos')).some((n) => n.tag === 'textarea' && n.attrs['data-path'] === 'reviewer'), 'sin JSON para un revisor');
  const serv = p.todo(p.sec('sitio')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'site.mailbox.provider');
  assert.ok(serv && serv.hijos.some((o) => o.textContent === 'Azure Blob Storage'), 'el servicio del buzón, de una lista');
  assert.match(p.textoDe('paridad'), /corre el lint en la integración/);
  assert.doesNotMatch(p.textoDe('paridad'), /"rasgos"/, 'sin el JSON de la definición');
});

test('T5 SiteMailbox_GcsOfrecido_ConSuCampoBucket @story-1.3 @ac-2 — la pantalla ofrece gcs y, elegido, pide el bucket en vez de cuenta y carpeta', async () => {
  const extras = { servicios: ['azure-blob', 'gcs'], campos: { 'azure-blob': ['account', 'container'], gcs: ['bucket'] }, nombres: { 'azure-blob': 'Azure Blob Storage', gcs: 'Google Cloud Storage' } };
  const seccion = (mailbox) => ({ id: 'sitio', titulo: 'sitio', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], borrador: { site: { mailbox } }, extras });
  const gcs = await pantallaFalsa([seccion({ provider: 'gcs', bucket: 'acme-buzon-lab' })]);
  assert.strictEqual(gcs.error, null);
  const serv = gcs.todo(gcs.sec('sitio')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'site.mailbox.provider');
  assert.ok(serv && serv.hijos.some((o) => o.textContent === 'Google Cloud Storage'), 'gcs, con su nombre, en la lista de servicios');
  const rutas = gcs.todo(gcs.sec('sitio')).map((n) => n.attrs['data-path']).filter((r) => /^site\.mailbox\./.test(r || ''));
  assert.ok(rutas.includes('site.mailbox.bucket'), 'el campo bucket');
  assert.ok(!rutas.includes('site.mailbox.account') && !rutas.includes('site.mailbox.container'), 'sin cuenta ni carpeta de Azure');
  const azure = await pantallaFalsa([seccion({ provider: 'azure-blob', account: 'acmeruns', container: 'corridas' })]);
  const rutasAzure = azure.todo(azure.sec('sitio')).map((n) => n.attrs['data-path']).filter((r) => /^site\.mailbox\./.test(r || ''));
  assert.ok(rutasAzure.includes('site.mailbox.account') && rutasAzure.includes('site.mailbox.container') && !rutasAzure.includes('site.mailbox.bucket'), 'Azure, como hoy');
});

test('Nombres_Guia_DiceElPermisoDeLosPipelines — la instalación normal cuenta qué permiso pide SITE_PIPELINES_TOKEN y qué se ve sin él', () => {
  for (const [f, sin] of [['organization-site.md', /Sin él, la pestaña pide el número del pipeline a mano/], ['organization-site.en.md', /Without it, the tab asks for the pipeline number by hand/]]) {
    const fila = texto(`guides/${f}`).split('\n').find((l) => l.startsWith('| `SITE_PIPELINES_TOKEN` |'));
    assert.ok(fila, `${f}: la fila propia de SITE_PIPELINES_TOKEN`);
    assert.match(fila, /\*Build: Read\*/, `${f}: el permiso`);
    assert.match(fila, sin, `${f}: qué se ve sin él`);
  }
});

// ── la marca de la organización ────────────────────────────────────────────────────────────────────────────────────
test('Marca_ElLectorValidaSiteBrand — nombre, logo dentro del repo de operaciones (.png o .svg) y qué hacer en oscuro', () => {
  const problemas = (brand) => OPS.parse(JSON.stringify({ version: 1, owners: { default: LEAD }, site: { brand } })).problems.map((p) => p.path);
  assert.deepStrictEqual(problemas({ name: 'Acme', logo: 'marca/logo.png', dark: 'keep' }), []);
  assert.deepStrictEqual(problemas({ logo: 'marca/logo.svg', dark: 'invert' }), []);
  for (const logo of ['../logo.png', '/etc/logo.png', 'marca/../../x.png', 'marca/logo.gif', 'marca/logo.png?x', '']) assert.deepStrictEqual(problemas({ logo }), ['site.brand.logo'], JSON.stringify(logo));
  assert.deepStrictEqual(problemas({ name: 'x'.repeat(81) }), ['site.brand.name']);
  assert.deepStrictEqual(problemas({ dark: 'grises' }), ['site.brand.dark']);
  assert.deepStrictEqual(problemas({ color: 'rojo' }), ['site.brand.color'], 'una clave que no conoce');
});

test('Marca_LaOrganizacionEnPersonas_ConVistaPrevia — se edita en Configuración; un lector viejo dice que no sabe leerla', async () => {
  const sec = { id: 'organizacion', titulo: 'La organización', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], borrador: { site: { brand: { name: 'Acme', logo: 'marca/logo.png' } } } };
  const p = await pantallaFalsa([sec]);
  assert.strictEqual(p.error, null);
  const campos = p.todo(p.sec('organizacion')).filter((n) => ['input', 'select'].includes(n.tag)).map((n) => n.attrs['data-path']);
  assert.deepStrictEqual(campos, ['site.brand.name', 'site.brand.logo', 'site.brand.dark']);
  const img = p.todo(p.sec('organizacion')).find((n) => n.tag === 'img');
  assert.deepStrictEqual([img.attrs.src, img.attrs.class], ['/marca/logo', 'logo logo-previa invierte'], 'la vista previa, como se ve en la barra');
  assert.match(p.textoDe('organizacion'), /pedile a quien mantiene el sitio que suba la imagen/);
  // el lector de una versión anterior no conoce site.brand: la sección no se edita y lo dice
  const viejo = { ...OPS, SITE_KEYS: OPS.SITE_KEYS.filter((k) => k !== 'brand') };
  const ops = clon({ 'operations.json': opsBase() });
  await conPestana({ fuentes: fuentesCon({ ops }), opciones: { lectores: { 'operations-config.js': viejo } } }, async ({ h, entrar }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    const o = r.secciones.find((s) => s.id === 'organizacion');
    assert.deepStrictEqual([o.estado, o.motivo], ['no_reader', 'esta versión del arnés todavía no sabe leer la marca de la organización (site.brand)']);
  });
});

// ── quién entra al sitio lo decide la lista, y el inicio de sesión elegido se ve ─────────
test('T6 2.40-Personas_EditaLaLista @story-2.40 @ac-6 @ac-5', async () => {
  // (la lista vive en operations.json como las demás secciones de Personas)
  const M = 'mant@acme.example';
  const conLista = { version: 1, owners: { default: LEAD }, reviewers: { watcher: ['w@acme.example'] },
    site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV, 'dev.a.casa@mail.example'] }], refresh_minutes: 20, mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } },
    people: { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } };
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': conLista }), config: conLista }) }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD); const tok = await token(lead);
    const s = (await h.pedir('/api/config', { cookie: lead })).json.secciones.find((x) => x.id === 'sitio');
    assert.deepStrictEqual(s.borrador.site.access, conLista.site.access, 'la sección trae la lista');
    assert.strictEqual(s.extras.migracion, undefined, 'con la lista puesta, sin aviso de migración');
    const rev = async (access) => (await escribir('/api/config/revisar', lead, tok, { seccion: 'sitio', borrador: { site: { ...conLista.site, access } } })).json;
    // sumar a alguien, sumar un correo, cambiar el rol: cada pedido cambia sólo esa entrada; el resto, byte por byte
    const cambios = [
      ['sumar a alguien', [...conLista.site.access, { role: 'maintainer', emails: [M] }]],
      ['sumar un correo', [conLista.site.access[0], { role: 'dev', emails: [DEV, 'dev.a.casa@mail.example', 'dev.a.otra@mail.example'] }]],
      ['cambiar el rol', [conLista.site.access[0], { role: 'maintainer', emails: [DEV, 'dev.a.casa@mail.example'] }]],
      ['sacar un correo', [conLista.site.access[0], { role: 'dev', emails: [DEV] }]],
      ['sacar a alguien', [conLista.site.access[0]]],
    ];
    for (const [caso, access] of cambios) {
      const r = await rev(access);
      assert.strictEqual(r.ok, true, `${caso}: ${JSON.stringify(r.problems)}`);
      assert.strictEqual(r.texto, ORG.formatJson({ ...conLista, site: { ...conLista.site, access } }), caso);
    }
    // sin nadie que mantenga no se propone; un correo repetido, con su ruta
    const sinMant = await rev([{ role: 'dev', emails: [DEV] }]);
    assert.strictEqual(sinMant.ok, false);
    assert.ok(sinMant.problems.some((p) => p.path === 'site.access' && /quedaría sin nadie que pueda entrar a esta pestaña/.test(p.message)), JSON.stringify(sinMant.problems));
    const repetido = await rev([{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: ['LEAD@acme.example'] }]);
    assert.ok(repetido.problems.some((p) => p.path === 'site.access.1.emails.0'));
    const sinMi = await rev([{ role: 'maintainer', emails: [M] }]);
    assert.match(sinMi.advertencia, /no estás en la lista que proponés: al mergear perdés el acceso/);
    // proponer revalida: un texto sin ningún maintainer no se propone aunque se arme a mano
    const aMano = ORG.formatJson({ ...conLista, site: { ...conLista.site, access: [{ role: 'dev', emails: [DEV] }] } });
    const p = (await escribir('/api/config/proponer', lead, tok, { seccion: 'sitio', texto: aMano, oid: 'x' })).json;
    assert.strictEqual(p.ok, false);
    assert.match(p.message, /sin nadie que pueda entrar/);
  });
  // la migración: sin site.access, la sección arranca con la lista armada con lo de hoy y la propone sin site.maintainers
  const hoy = { version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD], refresh_minutes: 20 }, people: conLista.people };
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': hoy }), config: hoy }) }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD); const tok = await token(lead);
    const s = (await h.pedir('/api/config', { cookie: lead })).json.secciones.find((x) => x.id === 'sitio');
    assert.deepStrictEqual(s.borrador.site, { refresh_minutes: 20, access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV] }] });
    assert.match(s.extras.migracion, /se armó con lo de hoy/);
    const r = (await escribir('/api/config/revisar', lead, tok, { seccion: 'sitio', borrador: s.borrador })).json;
    assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
    assert.strictEqual(r.texto, ORG.formatJson({ ...hoy, site: s.borrador.site }), 'el pedido cambia sólo site');
  });
  // si todo lo de hoy está mal escrito, la sección igual avisa que quedó afuera (aunque no haya lista para proponer)
  const basura = { version: 1, owners: { default: LEAD }, site: { maintainers: ['no es un correo'] } };
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': basura }), config: opsBase() }) }, async ({ h, entrar }) => {
    const s = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((x) => x.id === 'sitio');
    assert.match(String(s.extras.migracion), /1 correo .*quedó afuera/, JSON.stringify(s.extras));
  });
  // la pantalla: sumar a alguien, sumar un correo y elegir el rol, sin JSON a mano
  const sec = { id: 'sitio', titulo: 'sitio', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [],
    borrador: { site: { access: [{ role: 'maintainer', emails: [LEAD] }] } }, extras: { servicios: ['azure-blob'], conAcceso: true, migracion: 'la lista se armó con lo de hoy' } };
  const pant = await pantallaFalsa([sec]);
  assert.strictEqual(pant.error, null);
  // un correo escrito es una etiqueta con su ruta; uno recién sumado, un campo
  const campos = () => pant.todo(pant.sec('sitio')).filter((n) => ['input', 'select', 'span'].includes(n.tag)).map((n) => n.attrs['data-path']).filter((x) => /^site\.access/.test(x || ''));
  assert.deepStrictEqual(campos(), ['site.access.0.role', 'site.access.0.emails.0']);
  assert.match(pant.textoDe('sitio'), /la lista se armó con lo de hoy/);
  await pant.click('+ Agregar persona', 'sitio');
  assert.deepStrictEqual(campos(), ['site.access.0.role', 'site.access.0.emails.0', 'site.access.1.role', 'site.access.1.emails.0']);
  // el + del primer renglón suma un correo
  await pant.click('+', 'sitio');
  assert.ok(campos().includes('site.access.0.emails.1'), campos().join(' '));
  const rol = pant.todo(pant.sec('sitio')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'site.access.0.role');
  assert.deepStrictEqual(rol.hijos.map((o) => o.textContent), ['Mantiene el sitio', 'Programador']);
  assert.ok(!pant.todo(pant.sec('sitio')).some((n) => n.attrs['data-path'] === 'site.maintainers'), 'con la lista, la forma de antes no se edita');
});

test('T10 2.40-InicioDeSesion_Visible @story-2.40 @ac-8', async () => {
  const org = crypto.randomUUID();
  const textoDe = (env) => validarConfiguracion(H.envBase(env)).cfg.inicioDeSesion;
  const casos = [
    [{}, 'oidc', null, /OpenID Connect/],
    [{ SITE_AUTH_PROVIDER: 'microsoft', SITE_OIDC_ISSUER: `https://login.microsoftonline.com/${org}/v2.0` }, 'microsoft', 'organization', /Microsoft.*directorio de la organización/],
    [{ SITE_AUTH_PROVIDER: 'microsoft', SITE_AUTH_MICROSOFT_ACCOUNTS: 'any', SITE_AUTH_MICROSOFT_TENANT: org, SITE_OIDC_ISSUER: 'https://login.microsoftonline.com/common/v2.0' }, 'microsoft', 'any', /cualquier cuenta de trabajo o escuela.*invitados/],
    [{ SITE_AUTH_PROVIDER: 'google', SITE_AUTH_ALLOWED_DOMAINS: 'acme.example' }, 'google', null, /Google/],
    [{ SITE_AUTH_PROVIDER: 'github', SITE_AUTH_GITHUB_ORG: 'acme' }, 'github', null, /GitHub/],
  ];
  for (const [env, proveedor, modo, rx] of casos) {
    const i = textoDe(env);
    assert.ok(i, proveedor);
    assert.deepStrictEqual([i.proveedor, i.modo], [proveedor, modo], proveedor);
    assert.match(i.texto, rx, proveedor);
    assert.doesNotMatch(i.texto, new RegExp(org), 'sin el inquilino');
  }
  // la pestaña lo trae en la sección del sitio, y la pantalla lo muestra sin un campo para cambiarlo
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': opsBase() }) }) }, async ({ h, entrar }) => {
    const s = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((x) => x.id === 'sitio');
    assert.match(s.extras.inicioDeSesion.texto, /OpenID Connect/);
  });
  const sec = { id: 'sitio', titulo: 'sitio', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], borrador: { site: { access: [{ role: 'maintainer', emails: [LEAD] }] } },
    extras: { conAcceso: true, inicioDeSesion: { proveedor: 'microsoft', modo: 'any', texto: 'Microsoft, con cualquier cuenta de trabajo o escuela' } } };
  const p = await pantallaFalsa([sec]);
  assert.match(p.textoDe('sitio'), /Con qué se entra: Microsoft, con cualquier cuenta de trabajo o escuela/);
  assert.match(p.textoDe('sitio'), /se cambia en la instalación/);
  // (el único «provider» de la sección es el servicio del buzón, site.mailbox.provider)
  assert.ok(!p.todo(p.sec('sitio')).some((n) => /inicio|auth|^(?!site\.mailbox\.).*provider/i.test(n.attrs['data-path'] || '')), 'sin un campo para cambiarlo');
});

// ── los cambios de un mantenedor se aplican solos ───────────────────────────────────────────────────────────
test('T1 Lector_AutoApply_SoloSiONo @story-2.39 @ac-1', () => {
  for (const v of [true, false]) assert.strictEqual(OPS.parse(ORG.formatJson(opsBase({ site: { maintainers: [LEAD], auto_apply: v } }))).ok, true, `auto_apply: ${v}`);
  assert.strictEqual(OPS.parse(ORG.formatJson(opsBase())).ok, true, 'sin la clave vale');
  const r = OPS.parse(ORG.formatJson(opsBase({ site: { maintainers: [LEAD], auto_apply: 'si' } })));
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.problems.map((p) => [p.path, p.message]), [['site.auto_apply', 'tiene que ser true o false']]);
});

test('T2 Seccion_AutoApply_CambiaSoloSuHoja @story-2.39 @ac-2', () => {
  const s = ORG.seccionPorId('aplicar');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.rutas, s.idCorto], ['Los cambios de quien mantiene el sitio', 'operations.json', 'operaciones', 'operations-config.js', ['site.auto_apply'], 'operations']);
  const base = opsBase({ site: { maintainers: [LEAD], refresh_minutes: 15 } });
  const r = ORG.revisar({ seccion: 'aplicar', texto: ORG.formatJson(base), borrador: { site: { maintainers: ['otro@acme.example'], refresh_minutes: 30, auto_apply: true } }, lectores: { 'operations-config.js': OPS } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  assert.strictEqual(r.texto, ORG.formatJson({ ...base, site: { ...base.site, auto_apply: true } }), 'sólo la hoja del interruptor');
  // en la pestaña Personas, junto a «El sitio», con su editor de tres opciones
  const codigo = pantallaEnCastellano();
  assert.match(codigo, /\['quien', 'Quién puede qué', \['sitio', 'personas', 'responsables', 'aprobaciones', 'aplicar'\]/);
  assert.match(codigo, /aplicar: editorAplicar/);
  for (const t of ['Otra persona lo aprueba (de fábrica)', 'Entra directo: el sitio lo aprueba solo', 'Otra persona lo aprueba: el cambio espera su visto bueno']) assert.ok(codigo.includes(t), t);
});

/** El repo de operaciones por HTTP, Azure de juguete que deja completar y mueve main, y la pestaña encima. */
async function conAplicar({ autoApply, politica = 'autor', ops = null, masPoliticas = () => [], log = () => {}, esperaRefrescoMs, escrito = false }, fn) {
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  let ado, r, dir;
  const remotos = { operaciones: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'ops', web: 'https://dev.azure.com/acme/Proy/_git/ops' } };
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'ops' });
    const pol = { isEnabled: true, isBlocking: true, type: { displayName: 'Minimum number of reviewers' }, settings: { minimumApproverCount: 1, creatorVoteCounts: politica === 'autor', scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } };
    ado.st.politicas = [pol, ...masPoliticas(ado)];
    const doc = ops || opsBase({ site: { maintainers: [LEAD], ...(autoApply === undefined ? {} : { auto_apply: autoApply }) } });
    ({ r, dir } = await opsPorHttp({ 'operations.json': doc }));
    ado.st.permitirCompletar = true;
    ado.st.alCompletar = (p) => { const s = r.ref(p.sourceRefName); spawnSync('git', ['update-ref', 'refs/heads/main', s], { cwd: r.bare }); };
    const f = fuentesCon({ ops: dir, config: doc, escrito });
    // el candado de la propuesta y el refresco: la prueba anota si se releyó con el candado tomado
    let dentro = false;
    const refrescos = [];
    f.exclusivo = async (fn2) => { dentro = true; try { return await fn2(); } finally { dentro = false; } };
    f.releerDeVerdad = true;
    f.refrescar = async () => {
      refrescos.push({ dentro });
      if (!f.releerDeVerdad) return;
      const ex = require('util').promisify(require('child_process').execFile);
      // con el entorno de git del sitio, como el clon: con el de la máquina, el git de Windows baja el archivo con CRLF y
      // la pestaña, que lo compara con el texto exacto que escribió, nunca lo ve aplicado
      const env = require('../site/sources.js').entornoDeGit();
      await ex('git', ['-c', `http.extraheader=Authorization: ${CAB}`, 'fetch', '-q', '--depth', '1', 'origin', 'main'], { cwd: dir, env });
      await ex('git', ['reset', '-q', '--hard', 'FETCH_HEAD'], { cwd: dir, env });
    };
    await conPestana({ fuentes: f, env: { SITE_OPERATIONS_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { azure: ado.base }, log, ...(esperaRefrescoMs === undefined ? {} : { esperaRefrescoMs }) } }, async (ctx) => {
      const lead = await ctx.entrar(LEAD); const tok = await ctx.token(lead);
      const estado = async () => (await ctx.h.pedir('/api/config', { cookie: lead })).json;
      const revisar = async (id, borrador) => (await ctx.escribir('/api/config/revisar', lead, tok, { seccion: id, borrador })).json;
      const proponer = async (id, texto) => { const s = (await estado()).secciones.find((x) => x.id === id); return (await ctx.escribir('/api/config/proponer', lead, tok, { seccion: id, texto, oid: s.oid })).json; };
      await fn({ ...ctx, ado, r, dir, f, refrescos, estado, revisar, proponer });
    });
  } finally { await cerrarTodos(r, ado); }
}
const parches = (ado) => ado.llamadas.filter((l) => l.method === 'PATCH');

test('T8 Interruptor_ElQueCuentaEsElDeMain @story-2.39 @ac-8', { skip: SIN_BACKEND }, async () => {
  // apagada en main: prenderla se propone y queda el pedido
  await conAplicar({ autoApply: false }, async ({ ado, revisar, proponer, r }) => {
    const rev = await revisar('aplicar', { site: { auto_apply: true } });
    assert.strictEqual(rev.ok, true, JSON.stringify(rev.problems));
    const antes = r.ref('refs/heads/main');
    const p = await proponer('aplicar', rev.texto);
    // con la opción apagada, la política que deja votar al autor apaga «Proponer»: no se aplica solo
    assert.strictEqual(p.ok, false, JSON.stringify(p));
    assert.match(p.message, /Allow requestors to approve their own changes/);
    assert.deepStrictEqual(parches(ado), []);
    assert.strictEqual(r.ref('refs/heads/main'), antes);
  });
  await conAplicar({ autoApply: false, politica: 'otro' }, async ({ ado, revisar, proponer, r }) => {
    const rev = await revisar('aplicar', { site: { auto_apply: true } });
    const antes = r.ref('refs/heads/main');
    const p = await proponer('aplicar', rev.texto);
    assert.strictEqual(p.ok, true, JSON.stringify(p));
    assert.match(p.message, /^Pull request abierto: /);
    assert.deepStrictEqual(parches(ado), [], 'prenderla nunca se aplica sola');
    assert.strictEqual(r.ref('refs/heads/main'), antes);
  });
  // prendida en main: apagarla se aplica solo
  await conAplicar({ autoApply: true }, async ({ ado, revisar, proponer, r }) => {
    const rev = await revisar('aplicar', { site: { auto_apply: false } });
    const p = await proponer('aplicar', rev.texto);
    assert.strictEqual(p.codigo, 'aplicado', JSON.stringify(p));
    assert.strictEqual(parches(ado).length, 1);
    assert.strictEqual(JSON.parse(r.archivoEn('refs/heads/main', 'operations.json')).site.auto_apply, false);
  });
});

test('T9 Pestana_Aplicado_RelleeYLoMuestra @story-2.39 @ac-9', { skip: SIN_BACKEND }, async () => {
  await conAplicar({ autoApply: true }, async ({ revisar, proponer, refrescos }) => {
    const rev = await revisar('responsables', { owners: { default: 'otro@acme.example' } });
    const p = await proponer('responsables', rev.texto);
    assert.deepStrictEqual([p.ok, p.codigo], [true, 'aplicado'], JSON.stringify(p));
    assert.deepStrictEqual(refrescos, [{ dentro: false }], 'releyó una vez, con el candado suelto');
    assert.match(p.message, /^Aplicado: el cambio ya está en la rama principal y el sitio lo usa/);
    assert.ok(p.enlace, 'con el enlace del pedido');
  });
  await conAplicar({ autoApply: true }, async ({ f, revisar, proponer, refrescos }) => {
    f.releerDeVerdad = false;
    const rev = await revisar('responsables', { owners: { default: 'otro@acme.example' } });
    const p = await proponer('responsables', rev.texto);
    assert.strictEqual(p.codigo, 'aplicado', JSON.stringify(p));
    assert.strictEqual(refrescos.length, 1);
    assert.match(p.message, /se completó.*próximo refresco/);
  });
  // lo que no queda aplicado pasa tal cual, sin releer
  await conAplicar({ autoApply: true }, async ({ ado, revisar, proponer, refrescos }) => {
    ado.st.evaluaciones = () => [{ configuration: { isEnabled: true, isBlocking: true, type: { displayName: 'Build' } }, status: 'rejected' }];
    const rev = await revisar('responsables', { owners: { default: 'otro@acme.example' } });
    const p = await proponer('responsables', rev.texto);
    assert.strictEqual(p.codigo, 'no_aplica_solo', JSON.stringify(p));
    assert.deepStrictEqual(refrescos, [], 'sin releer');
    assert.match(p.message, /^No se pudo aplicar solo: .*«Build»/);
  });
});

test('T9b A284-Pestana_AplicadoConLaFuenteAtrasada_LoMuestraYa — la copia todavía no trae el commit: la pestaña muestra lo aplicado igual', { skip: SIN_BACKEND }, async () => {
  await conAplicar({ autoApply: true, escrito: true }, async ({ f, revisar, proponer, estado }) => {
    // el refresco no trae nada nuevo: es la copia de operaciones, que la sube un trabajo aparte minutos después
    f.releerDeVerdad = false;
    const rev = await revisar('responsables', { owners: { default: 'otro@acme.example' } });
    const p = await proponer('responsables', rev.texto);
    assert.strictEqual(p.codigo, 'aplicado', JSON.stringify(p));
    assert.match(p.message, /^Aplicado: el cambio ya está en la rama principal y el sitio lo usa/, 'lo ve ya, no «en el próximo refresco»');
    const s = (await estado()).secciones.find((x) => x.id === 'responsables');
    assert.strictEqual(s.texto, rev.texto, 'la sección muestra lo aplicado');
    assert.deepStrictEqual(f.st.escritos.map((e) => [e.repo, e.archivos.map((a) => a.archivo)]), [['operaciones', ['operations.json']]]);
  });
});

test('T9c A284-Pestana_PedidoQueApruebaUnaPersona_LoMuestraAlEntrar — el pedido entra después: al verlo entrado, la sección muestra lo nuevo sin esperar el refresco', { skip: SIN_BACKEND }, async () => {
  await conAplicar({ autoApply: false, politica: 'otro', escrito: true }, async ({ ado, f, h, entrar, token, escribir, revisar, estado }) => {
    f.releerDeVerdad = false;
    const lead = await entrar(LEAD); const tok = await token(lead);
    const marca = crypto.randomBytes(16).toString('hex');
    const rev = await revisar('responsables', { owners: { default: 'otro@acme.example' } });
    const s0 = (await estado()).secciones.find((x) => x.id === 'responsables');
    const p = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: rev.texto, oid: s0.oid, marca })).json;
    assert.strictEqual(p.ok, true, JSON.stringify(p));
    assert.notStrictEqual(p.codigo, 'aplicado');
    // una persona lo aprueba y lo completa en la plataforma; el clon del sitio sigue en el commit de antes
    const pedido = ado.st.pedidos[0];
    ado.st.alCompletar(pedido);
    pedido.status = 'completed'; pedido.closedDate = new Date(AHORA).toISOString();
    const q = (await h.pedir(`/api/config/propuesta?seccion=responsables&marca=${marca}`, { cookie: lead })).json;
    assert.strictEqual(q.estado, 'aplicado', JSON.stringify(q));
    const s = (await estado()).secciones.find((x) => x.id === 'responsables');
    assert.strictEqual(s.texto, rev.texto, 'la sección muestra lo que entró');
    assert.deepStrictEqual(f.st.escritos.map((e) => [e.repo, e.archivos.map((a) => a.archivo)]), [['operaciones', ['operations.json']]]);
  });
});

test('T11 EstadoProponer_DiceSiSeAplicaSolo @story-2.39 @ac-10', { skip: SIN_BACKEND }, async () => {
  await conAplicar({ autoApply: true }, async ({ estado }) => {
    const p = (await estado()).proponer.operaciones;
    assert.deepStrictEqual([p.habilitado, p.aplicaSolo], [true, true], JSON.stringify(p));
  });
  await conAplicar({ autoApply: true, politica: 'otro' }, async ({ estado }) => {
    const p = (await estado()).proponer.operaciones;
    assert.deepStrictEqual([p.habilitado, p.aplicaSolo], [true, false], JSON.stringify(p));
    assert.match(p.motivoAplicar, /queda el pedido para aprobar/);
  });
  await conAplicar({ autoApply: false }, async ({ estado }) => {
    const p = (await estado()).proponer.operaciones;
    assert.strictEqual(p.habilitado, false, JSON.stringify(p));
    assert.match(p.motivo, /Allow requestors to approve their own changes/);
  });
  // la pantalla dice qué va a pasar antes de tocar «Proponer»
  const codigo = ORG.pantalla();
  assert.ok(codigo.includes('Se aplica solo: el sitio aprueba y completa el pull request'), 'el texto de «se aplica solo»');
});

test('Aplicado_RefrescoLento_ContestaAlTope @story-2.68 @ac-1', { skip: SIN_BACKEND }, async () => {
  // el refresco entero (con la bajada del buzón) tarda minutos: la respuesta sale al tope y el refresco sigue solo
  const registro = [];
  await conAplicar({ autoApply: true, esperaRefrescoMs: 200, log: (l) => registro.push(l) }, async ({ f, revisar, proponer, refrescos }) => {
    let fallar; const lento = new Promise((ok, mal) => { fallar = mal; });
    // se mide desde que arranca el refresco: armar y aplicar el cambio (git y la plataforma de juguete) tarda lo suyo
    let t0 = null;
    f.refrescar = async () => { refrescos.push({ lento: true }); t0 = Date.now(); await lento; };
    try {
      const rev = await revisar('responsables', { owners: { default: 'otro@acme.example' } });
      const p = await proponer('responsables', rev.texto);
      const tardo = Date.now() - t0;
      assert.deepStrictEqual([p.ok, p.codigo], [true, 'aplicado'], JSON.stringify(p));
      assert.match(p.message, /próximo refresco/);
      assert.ok(tardo < 2000, `contestó en ${tardo} ms, sin esperar el refresco`);
      assert.strictEqual(refrescos.length, 1, 'el refresco arrancó');
      assert.ok(registro.some((l) => /el refresco sigue/.test(l)), registro.join('\n'));
    } finally {
      // el refresco que siguió solo falla después de la respuesta: queda en el registro, no se pierde
      fallar(new Error('el buzón no contestó'));
    }
    for (let i = 0; i < 20 && !registro.some((l) => /el refresco falló/.test(l)); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(registro.some((l) => /el refresco falló/.test(l)), registro.join('\n'));
  });
});

test('Aplicado_RefrescoRapido_ComoHoy @story-2.68 @ac-2', { skip: SIN_BACKEND }, async () => {
  await conAplicar({ autoApply: true, esperaRefrescoMs: 30000 }, async ({ revisar, proponer }) => {
    const rev = await revisar('responsables', { owners: { default: 'otro@acme.example' } });
    const p = await proponer('responsables', rev.texto);
    assert.deepStrictEqual([p.ok, p.codigo], [true, 'aplicado'], JSON.stringify(p));
    assert.match(p.message, /^Aplicado: el cambio ya está en la rama principal y el sitio lo usa/);
  });
});

test('T19 Pestana_RefrescoFalla_LoAnotaYSigue @story-2.39 @ac-9', { skip: SIN_BACKEND }, async () => {
  const registro = [];
  await conAplicar({ autoApply: true, log: (l) => registro.push(l) }, async ({ f, revisar, proponer }) => {
    f.refrescar = async () => { throw new Error('el repo no contestó'); };
    const rev = await revisar('responsables', { owners: { default: 'otro@acme.example' } });
    const p = await proponer('responsables', rev.texto);
    assert.deepStrictEqual([p.ok, p.codigo], [true, 'aplicado'], JSON.stringify(p));
    assert.match(p.message, /próximo refresco/);
    assert.ok(registro.some((l) => /el refresco falló/.test(l)), registro.join('\n'));
  });
});

test('T20 EstadoProponer_UnArchivoQueNoSeAplicaSolo_ElRepoTampoco @story-2.39 @ac-10', { skip: SIN_BACKEND }, async () => {
  // la del mínimo de revisores deja votar al autor en toda la rama; otra, con filtro, pide un revisor distinto para operations.json
  const requeridaParaOps = (ado) => [{ isEnabled: true, isBlocking: true, type: { displayName: 'Required reviewers' },
    settings: { minimumApproverCount: 1, creatorVoteCounts: false, addedFilesOnly: false, requiredReviewerIds: ['grupo-de-quienes-mantienen'], filenamePatterns: ['/operations.json'], scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
  await conAplicar({ autoApply: true, masPoliticas: requeridaParaOps }, async ({ estado }) => {
    const p = (await estado()).proponer.operaciones;
    assert.strictEqual(p.porArchivo['operations.json'].aplicaSolo, false, JSON.stringify(p));
    assert.strictEqual(p.porArchivo['scripts/nightly/dashboard/sources.json'].aplicaSolo, true, JSON.stringify(p));
    assert.deepStrictEqual([p.habilitado, p.aplicaSolo], [true, false], 'el repo entero no se aplica solo si un archivo no');
  });
});

// ── la pestaña con la copia de operaciones ─────────────────────────────────────────────────────────
const COPIA = require(path.join(H.SITE, 'operations-copy.js'));
const { prepararClonDeEscritura } = require(path.join(H.SITE, 'sources.js'));
// stable-data: la hora real sólo fecha las fotos del almacén en memoria; ninguna prueba compara contra ella
/** La foto de `dir` (un clon con commit) abierta en una carpeta, como la deja `bajar`: `{ carpeta, indice }`. */
async function fotoDe(dir) {
  const blobs = new Map();
  const al = {
    async get(n) { const b = blobs.get(n); return b ? { status: 200, cuerpo: b } : { status: 404, cuerpo: Buffer.alloc(0) }; },
    async put(n, c) { blobs.set(n, Buffer.from(c)); return { status: 201 }; },
    async list(p) { return { status: 200, blobs: [...blobs.keys()].filter((k) => k.startsWith(p)).map((name) => ({ name, modificado: Date.now() })) }; },
    async del(n) { blobs.delete(n); return { status: 202 }; },
  };
  const s = await COPIA.subir({ repo: dir, almacen: al });
  assert.strictEqual(s.ok, true, s.motivo);
  const b = await COPIA.bajar({ almacen: al, dir: tmp('site-config-copia-') });
  assert.strictEqual(b.ok, true, b.motivo);
  return b;
}
const huellaDeCarpeta = (d) => { const out = []; const ir = (x) => { for (const e of fs.readdirSync(x, { withFileTypes: true }).sort((a, z) => a.name.localeCompare(z.name))) { const p = path.join(x, e.name); if (e.isDirectory()) ir(p); else out.push(`${path.relative(d, p)}:${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`); } }; ir(d); return out.join('\n'); };
const ENV_COPIA = { SITE_OPERATIONS_SOURCE: 'copy', SITE_OPERATIONS_COPY: 'acmeops/copia', SITE_OPERATIONS_TOKEN: '' };

test('T18 2.34-Config_VersionDelIndice @story-2.34 @ac-10 — con la copia, la versión de cada archivo sale del índice', async () => {
  // 🔴 rojo: la carpeta de la foto no tiene git, y cada sección queda «ilegible» sin versión.
  const ops = clon({ 'operations.json': opsBase(), 'scripts/ci/product-parity.json': { grupos: {}, rasgos: [], diferencias_declaradas: [] } });
  const { carpeta, indice } = await fotoDe(ops);
  assert.ok(!fs.existsSync(path.join(carpeta, '.git')));
  await conPestana({ fuentes: fuentesCon({ ops: carpeta, indice }), env: ENV_COPIA }, async ({ h, entrar }) => {
    const lead = await entrar(LEAD);
    const r = (await h.pedir('/api/config', { cookie: lead })).json;
    const resp = r.secciones.find((x) => x.id === 'responsables');
    assert.strictEqual(resp.estado, 'cargado', JSON.stringify(resp));
    assert.strictEqual(resp.oid, indice.archivos['operations.json']);
    assert.strictEqual(resp.oid, g(ops, 'rev-parse', 'HEAD:operations.json'), 'la misma versión que da git en el repo');
    const par = r.secciones.find((x) => x.archivo === 'scripts/ci/product-parity.json');
    if (par) assert.strictEqual(par.oid, indice.archivos['scripts/ci/product-parity.json']);
  });
});

// Clon_ConAutocrlfGlobal_BajaConLosBytesDeMain @story-2.29 @ac-5
// Git escribe un clon con CRLF cuando la configuración pide `core.autocrlf=true`: la del sistema (Git para Windows la
// trae) o la de la persona. El clon del sitio baja con su propio entorno (`entornoDeGit` de sources.js), sin la del
// sistema y con autocrlf apagado: los bytes del disco son los de main, y su versión es la de main. Acá la pide una
// configuración global de juguete, así se mide igual en los tres sistemas.
// 🔴 Falla con: un entorno que no apaga autocrlf (el clon baja con CRLF, su versión no coincide nunca con la de main y
//    todo pedido sale «el archivo cambió desde que lo abriste»). El control (un clon a secas baja con CRLF) dice que la
//    prueba mide algo en esta máquina.
test('Clon_ConAutocrlfGlobal_BajaConLosBytesDeMain @story-2.29 @ac-5', async () => {
  const { entornoDeGit } = require(path.join(H.SITE, 'sources.js'));
  const ops = clon({ 'operations.json': opsBase() });
  const raiz = tmp('site-config-crlf-');
  const global = path.join(raiz, 'gitconfig');
  fs.writeFileSync(global, '[core]\n\tautocrlf = true\n');
  const clonar = (destino, env) => {
    const r = spawnSync('git', ['clone', '-q', ops, destino], { encoding: 'utf8', env });
    assert.strictEqual(r.status, 0, r.stderr);
    return fs.readFileSync(path.join(destino, 'operations.json'), 'utf8');
  };
  assert.ok(clonar(path.join(raiz, 'a-secas'), { ...process.env, GIT_CONFIG_GLOBAL: global }).includes('\r\n'), 'el control: un clon a secas baja con CRLF');
  const delSitio = path.join(raiz, 'del-sitio');
  assert.ok(!clonar(delSitio, entornoDeGit({ ...process.env, GIT_CONFIG_GLOBAL: global })).includes('\r'), 'el clon del sitio baja con los bytes de main');
  let resp = null;
  await conPestana({ fuentes: fuentesCon({ ops: delSitio }) }, async ({ h, entrar }) => {
    resp = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((x) => x.id === 'responsables');
  });
  assert.strictEqual(resp.estado, 'cargado', JSON.stringify(resp));
  assert.strictEqual(resp.oid, g(ops, 'rev-parse', 'HEAD:operations.json'), 'la versión de main');
  assert.strictEqual(resp.texto, ORG.formatJson(opsBase()), 'y el texto de main');
});

test('T19 2.34-Proponer_ContraMainFresco @story-2.34 @ac-10 — «Proponer» compara contra main recién traído y arma ahí', { skip: SIN_BACKEND }, async () => {
  // 🔴 rojo: la propuesta compara contra la foto (de hasta 15 minutos atrás) y pisa un cambio mergeado en el medio.
  const { arrancarGithubFalso } = require('./lib/fake-github-api.js');
  const remotos = { operaciones: { platform: 'github', org: 'acme', repo: 'ops', web: 'https://github.example/acme/ops' } };
  let gh, r, dir;
  try {
    gh = await arrancarGithubFalso({ owner: 'acme', repo: 'ops' });
    gh.st.reglas = [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }];
    ({ r, dir } = await opsPorHttp({ 'operations.json': opsBase() }));
    const { carpeta, indice } = await fotoDe(dir);
    const antes = huellaDeCarpeta(carpeta);
    const dirEscritura = path.join(tmp('site-config-esc-'), 'operaciones-escritura');
    const escritura = () => prepararClonDeEscritura({ dir: dirEscritura, url: r.url });
    await conPestana({ fuentes: fuentesCon({ ops: carpeta, indice, escritura }), env: { ...ENV_COPIA, SITE_OPERATIONS_REPO: r.url, SITE_OPERATIONS_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { github: gh.base } } }, async ({ h, entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      const abierta = (await h.pedir('/api/config', { cookie: lead })).json;
      assert.strictEqual(abierta.proponer.operaciones.habilitado, true, JSON.stringify(abierta.proponer));
      const s = abierta.secciones.find((x) => x.id === 'responsables');
      const rev = (await escribir('/api/config/revisar', lead, tok, { seccion: 'responsables', borrador: { owners: { default: 'otro@acme.example' } } })).json;
      // main cambió después de la copia: «recargá», ninguna rama
      r.cambiar({ 'operations.json': ORG.formatJson(opsBase({ owners: { default: 'alguien@acme.example' } })) });
      const p1 = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: rev.texto, oid: s.oid })).json;
      assert.strictEqual(p1.ok, false);
      assert.match(p1.message, /el archivo cambió desde que lo abriste: recargá/);
      assert.deepStrictEqual(r.empujes, [], 'cero ramas');
      // con la versión actual de main, el pedido se arma sobre esa punta
      const oidMain = g(dirEscritura, 'rev-parse', 'FETCH_HEAD:operations.json');
      const p2 = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: rev.texto, oid: oidMain })).json;
      assert.strictEqual(p2.ok, true, p2.message);
      assert.strictEqual(r.empujes.length, 1);
      const sha = r.empujes[0].despues;
      assert.strictEqual(g(dirEscritura, 'rev-parse', `${sha}^`), g(dirEscritura, 'rev-parse', 'FETCH_HEAD'), 'el commit va sobre la punta recién traída');
      assert.strictEqual(huellaDeCarpeta(carpeta), antes, 'la carpeta de la foto no cambió');
      assert.ok(!fs.existsSync(path.join(carpeta, '.git')), 'la escritura nunca toca la carpeta de la foto');
    });
  } finally { await cerrarTodos(r, gh); }
});

test('T20 2.34-Proponer_SinCredencialDescarga @story-2.34 @ac-10 @ac-16 — la copia sin credencial de escritura: valida y descarga', async () => {
  // 🔴 rojo: con la copia, «Proponer» queda prendido sin credencial, o «Revisar» deja de validar.
  const ops = clon({ 'operations.json': opsBase() });
  const { carpeta, indice } = await fotoDe(ops);
  await conPestana({ fuentes: fuentesCon({ ops: carpeta, indice }), env: ENV_COPIA }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD); const tok = await token(lead);
    const r = (await h.pedir('/api/config', { cookie: lead })).json;
    assert.strictEqual(r.proponer.operaciones.habilitado, false);
    assert.match(r.proponer.operaciones.motivo, /sin identidad de escritura/);
    const rev = (await escribir('/api/config/revisar', lead, tok, { seccion: 'responsables', borrador: { owners: { default: 'otro@acme.example' } } })).json;
    assert.strictEqual(rev.texto, ORG.formatJson({ ...opsBase(), owners: { default: 'otro@acme.example' } }), 'el JSON validado, para descargar');
    const p = (await escribir('/api/config/proponer', lead, tok, { seccion: 'responsables', texto: rev.texto, oid: r.secciones.find((x) => x.id === 'responsables').oid })).json;
    assert.strictEqual(p.ok, false);
    assert.match(p.message, /sin identidad de escritura/);
  });
});

// ── las fichas que muestra el sitio ──────────────────────────────────────────────────────────────────────
test('T16 2.36-Clave_HiddenCardsValida @story-2.36 @ac-2 — site.hidden_cards: una lista de identificadores de la lista; lo demás, con su ruta', () => {
  const FICHAS = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'cards.js')).FICHAS;
  const con = (hidden_cards) => OPS.parse(ORG.formatJson(opsBase({ site: { maintainers: [LEAD], hidden_cards } })));
  assert.strictEqual(con([FICHAS[0].id, FICHAS[3].id]).ok, true);
  assert.strictEqual(con([]).ok, true, 'una lista vacía vale: se muestran todas');
  assert.strictEqual(OPS.parse(ORG.formatJson(opsBase())).ok, true, 'sin la clave vale');
  const malas = con([FICHAS[0].id, 'no_existe', 7, FICHAS[0].id]);
  assert.strictEqual(malas.ok, false);
  assert.deepStrictEqual(malas.problems.map((p) => p.path), ['site.hidden_cards.1', 'site.hidden_cards.2', 'site.hidden_cards.3']);
  assert.match(malas.problems[0].message, /no es una ficha del sitio/);
  assert.match(malas.problems[2].message, /repetida/);
  const forma = con('backlog');
  assert.strictEqual(forma.ok, false);
  assert.deepStrictEqual(forma.problems.map((p) => [p.path, p.message]), [['site.hidden_cards', 'tiene que ser una lista de identificadores de ficha']]);
});

test('T17 2.36-Seccion_FichasQueMuestraElSitio @story-2.36 @ac-2 — la sección está en «Avisos y la noche» y propone un cambio que toca sólo site.hidden_cards', async () => {
  const s = ORG.seccionPorId('fichas');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.rutas, s.idCorto], ['Fichas que muestra el sitio', 'operations.json', 'operaciones', 'operations-config.js', ['site.hidden_cards'], 'operations']);
  const base = opsBase({ site: { maintainers: [LEAD], refresh_minutes: 15 } });
  const r = ORG.revisar({ seccion: 'fichas', texto: ORG.formatJson(base), borrador: { site: { maintainers: ['otro@acme.example'], refresh_minutes: 30, hidden_cards: ['backlog', 'pasos'] } }, lectores: { 'operations-config.js': OPS } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  assert.strictEqual(r.texto, ORG.formatJson({ ...base, site: { ...base.site, hidden_cards: ['backlog', 'pasos'] } }), 'sólo la hoja de las fichas');
  // sacar todas las ocultas saca la clave, sin dejar un objeto vacío
  const vuelta = ORG.revisar({ seccion: 'fichas', texto: r.texto, borrador: { site: { maintainers: [LEAD], refresh_minutes: 15 } }, lectores: { 'operations-config.js': OPS } });
  assert.strictEqual(vuelta.texto, ORG.formatJson(base));
  const codigo = pantallaEnCastellano();
  assert.match(codigo, /\['avisos', 'Avisos y la noche', \['canal', 'espera', 'contexto', 'fichas', 'hilos'\]/);
  assert.match(codigo, /fichas: editorFichas/);
  // en el sitio, la sección llega con las 25 fichas y su casilla
  const ops = clon({ 'operations.json': opsBase() });
  await conPestana({ fuentes: fuentesCon({ ops }) }, async ({ h, entrar }) => {
    const sec = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((x) => x.id === 'fichas');
    assert.strictEqual(sec.estado, 'cargado');
    assert.strictEqual(sec.extras.fichas.length, require(path.join(ROOT, 'scripts', 'site', 'tabs', 'cards.js')).FICHAS.length);
    assert.deepStrictEqual(Object.keys(sec.extras.fichas[0]).sort(), ['id', 'paraQue', 'pestana', 'titulo']);
  });
});

test('T17b 2.36-Editor_CasillaPorFicha @story-2.36 @ac-2 — una casilla por ficha, tildada si se muestra; destildar la agrega a site.hidden_cards en el borrador', async () => {
  const REALES = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'cards.js')).FICHAS;
  const fichas = ['backlog', 'mutacion', 'pasos'].map((id) => { const f = REALES.find((x) => x.id === id); assert.ok(f, `${id} está en la lista real`); return { id: f.id, titulo: f.titulo, paraQue: f.paraQue, pestana: f.pestana }; });
  const sec = { id: 'fichas', titulo: 'Fichas que muestra el sitio', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], extras: { fichas }, borrador: { site: { maintainers: [LEAD], hidden_cards: ['pasos', 'ficha_de_otra_version'] } } };
  const p = await pantallaFalsa([sec]);
  assert.strictEqual(p.error, null);
  const casillas = p.todo(p.sec('fichas')).filter((n) => n.tag === 'input' && n.attrs.type === 'checkbox');
  assert.deepStrictEqual(casillas.map((c) => c.attrs['data-path']), ['site.hidden_cards.mutacion', 'site.hidden_cards.backlog', 'site.hidden_cards.pasos'], 'agrupadas por pestaña: Arnés, Proyectos, Ejecuciones');
  assert.deepStrictEqual(casillas.map((c) => Boolean(c.checked)), [true, true, false], 'la oculta viene destildada');
  assert.match(p.textoDe('fichas'), /ficha_de_otra_version/, 'una oculta que esta versión no conoce se nombra y se conserva');
  // destildar una la agrega al borrador; volver a tildar la oculta la saca
  casillas[0].checked = false; casillas[0].on.change({ target: casillas[0] });
  casillas[2].checked = true; casillas[2].on.change({ target: casillas[2] });
  await p.click('Revisar cambios', 'fichas');
  const enviado = p.pedidos.filter((x) => x.cuerpo && x.cuerpo.borrador).pop();
  assert.ok(enviado, 'Revisar manda el borrador');
  assert.deepStrictEqual([...enviado.cuerpo.borrador.site.hidden_cards].sort(), ['ficha_de_otra_version', 'mutacion']);
});

test('2.36-HiddenCards_ListaDelLectorIgualAlSitio @story-2.36 @ac-2 — el lector viaja solo con su copia de los identificadores: es la misma lista que muestra el sitio, y un desconocido es un problema', () => {
  const FICHAS = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'cards.js')).FICHAS;
  assert.deepStrictEqual([...OPS.CARD_IDS], FICHAS.map((f) => f.id), 'la copia del lector no es la lista de cards.js');
  const r = OPS.parse(ORG.formatJson(opsBase({ site: { maintainers: [LEAD], hidden_cards: ['no_existe'] } })));
  assert.deepStrictEqual(r.problems.map((p) => p.path), ['site.hidden_cards.0']);
});

// ── cómo se actualiza el sitio (`site.update`) ──────────────────────────────────────────────────────
test('T22 2.33-Clave_SiteUpdateValida @story-2.33 @ac-17 — "auto" y "notice" valen; otro valor, problema en site.update', () => {
  for (const v of ['auto', 'notice']) assert.strictEqual(OPS.parse(ORG.formatJson(opsBase({ site: { maintainers: [LEAD], update: v } }))).ok, true, `update: ${v}`);
  assert.strictEqual(OPS.parse(ORG.formatJson(opsBase())).ok, true, 'sin la clave vale (y el modo es «sólo aviso»)');
  for (const malo of ['si', true]) {
    const r = OPS.parse(ORG.formatJson(opsBase({ site: { maintainers: [LEAD], update: malo } })));
    assert.strictEqual(r.ok, false, JSON.stringify(malo));
    assert.deepStrictEqual(r.problems.map((p) => p.path), ['site.update']);
  }
  assert.ok(OPS.SITE_KEYS.includes('update'));
  const { modoDe } = require(path.join(ROOT, 'scripts', 'site', 'deploy', 'update-site.js'));
  const d = tmp('site-config-modo-');
  fs.writeFileSync(path.join(d, 'operations.json'), ORG.formatJson(opsBase()));
  assert.strictEqual(modoDe(path.join(d, 'operations.json')), 'notice', 'sin la clave, sólo aviso');
});

test('T23 2.33-Seccion_ProponeComoLasDemas @story-2.33 @ac-18 — «Cómo se actualiza el sitio» cambia sólo site.update', async () => {
  const s = ORG.seccionPorId('aldia');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.rutas, s.idCorto], ['Cómo se actualiza el sitio', 'operations.json', 'operaciones', 'operations-config.js', ['site.update'], 'operations']);
  const base = opsBase({ site: { maintainers: [LEAD], refresh_minutes: 15, auto_apply: false } });
  const r = ORG.revisar({ seccion: 'aldia', texto: ORG.formatJson(base), borrador: { site: { maintainers: ['otro@acme.example'], auto_apply: true, update: 'auto' } }, lectores: { 'operations-config.js': OPS } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  assert.strictEqual(r.texto, ORG.formatJson({ ...base, site: { ...base.site, update: 'auto' } }), 'sólo la hoja de la actualización');
  const codigo = pantallaEnCastellano();
  assert.match(codigo, /\['instalacion', 'El sitio y la instalación', \['organizacion', 'direccionSitio', 'aldia',/);
  assert.match(codigo, /aldia: editorActualizacionSitio/);
  for (const t of ['Sólo aviso (de fábrica, recomendado)', 'Automático: cada noche instala la versión nueva y, si algo falla, vuelve a la anterior', 'Sólo aviso: el sitio dice que hay una versión nueva y alguien la instala a mano']) assert.ok(codigo.includes(t), t);
  // la pestaña muestra el valor que hay
  const ops = clon({ 'operations.json': opsBase({ site: { maintainers: [LEAD], update: 'auto' } }) });
  await conPestana({ fuentes: fuentesCon({ ops }) }, async ({ h, entrar }) => {
    const sec = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((x) => x.id === 'aldia');
    assert.ok(sec && sec.estado === 'cargado', JSON.stringify(sec));
    assert.strictEqual(sec.borrador.site.update, 'auto');
  });
});

test('T24 2.33-LectorSabe_RutaConPunto @story-2.33 @ac-18 — un lector sin `update` en SITE_KEYS no sabe leer la sección', () => {
  const s = ORG.seccionPorId('aldia');
  const sinUpdate = { ...OPS, SITE_KEYS: OPS.SITE_KEYS.filter((k) => k !== 'update') };
  assert.strictEqual(ORG.lectorSabe(sinUpdate, s), false, 'la clave de arriba (site) existe, pero la hoja no');
  assert.strictEqual(ORG.lectorSabe(OPS, s), true);
  // la del interruptor de los cambios sigue sabiendo, y una sección sin rutas no cambia
  assert.strictEqual(ORG.lectorSabe(OPS, ORG.seccionPorId('aplicar')), true);
  assert.strictEqual(ORG.lectorSabe(sinUpdate, ORG.seccionPorId('aplicar')), true);
});

// ── «Tu tecnología»: la clave `stack` de team-repos.json ──
const RUNNERS = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'test-runners.js'));
// los repos de la organización que el servidor ofrece para «El filtro de cada repo» (reposDeLaOrganizacion)
const REPO_API = { platform: 'azure', org: 'acme', project: 'Prod', repo: 'api' };
const REPO_WEB = { platform: 'azure', org: 'acme', project: 'Prod', repo: 'web' };
const REPO_SITIO = { platform: 'github', org: 'acme', repo: 'sitio' };
// las terminaciones que reconoce el arnés, del mismo lector (code-files.js)
const CODE_FILES = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'code-files.js'));
const TEC_EXTRAS = { fabrica: RUNNERS.factoryTable(), internos: ['dotnet', 'vitest', 'jest', 'node'], reconocidas: CODE_FILES.byLanguage(), repos: [REPO_API, REPO_WEB, REPO_SITIO] };
const GO_ORG = { name: 'go', detect: 'go.mod', command: 'go test ./...', results: { format: 'junit', path: '{results}/junit.xml' } };
// una herramienta que el núcleo no trae (Elixir): la agrega la organización
const MIX = { name: 'mix', detect: 'mix.exs', command: 'mix test', results: { format: 'junit', path: '{results}/junit.xml' } };
async function pantallaTec(borrador, idioma = 'es', respuesta = {}) {
  const sec = SEC('tecnologia', { repo: 'perfil', borrador, extras: TEC_EXTRAS });
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), sec], idioma, hash: '#seccion-tecnologia', extras: respuesta });
  const caja = () => r.creados.filter((n) => n.attrs.id === 'seccion-tecnologia').pop();
  const todos = () => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(caja()); return out; };
  const texto = () => todos().map((n) => n.textContent || '').join(' | ');
  const boton = (re) => todos().filter((n) => n.tag === 'button' && re.test(n.textContent)).pop();
  const esperar = async () => { for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x)); };
  const revisado = async () => {
    boton(/^(Revisar cambios|Review changes)$/).on.click(); await esperar();
    return r.llamadas.filter((l) => /revisar/.test(l.ruta)).pop().cuerpo.borrador;
  };
  return { r, caja, todos, texto, boton, esperar, revisado };
}

test('T27 TeamRepos_StackKey_SinceVersion @story-8.48 @ac-27 @ac-33 — `stack` no se propone a una organización con un arnés anterior', async () => {
  // 🔴 rojo: la sección no existe, se propone a un perfil que pide un arnés que no lee `stack.rules`, o cambia otra cosa del archivo.
  const s = ORG.seccionPorId('tecnologia');
  assert.ok(s, 'hay una sección «Tu tecnología»');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['team-repos.json', 'perfil', 'team-repos.js', ['stack'], 'repos']);
  assert.ok(ORG.versionAtLeast(ORG.STACK_SINCE, ORG.COVERAGE_SINCE) && ORG.STACK_SINCE !== ORG.COVERAGE_SINCE, 'la versión de `stack` es posterior a la de cobertura');
  const borrador = { stack: { code_extensions: ['.ex'], rules: { test_names: 'snake' } } };
  for (const [v, espera] of [[ORG.COVERAGE_SINCE, new RegExp(`todavía no se puede proponer.*stack.*${ORG.STACK_SINCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)], [ORG.STACK_SINCE, PASO_EL_PORTON]]) {
    await conPerfil({ layer: capa(v) }, async ({ seccion, revisar, proponer }) => {
      const sec = await seccion('tecnologia');
      assert.strictEqual(sec.estado, 'cargado');
      assert.ok(sec.extras && sec.extras.fabrica.some((f) => f.name === 'pytest'), 'la sección trae la lista de fábrica');
      const r = await revisar('tecnologia', borrador);
      assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
      assert.deepStrictEqual(JSON.parse(r.texto), { ...TR_BASE, ...borrador }, 'el resto del archivo igual');
      assert.match((await proponer('tecnologia', r.texto)).message, espera);
    });
  }
});

test('T28 SiteConfig_StackSection_ShowsCurrentAndDefault @story-8.48 @ac-25 — lo de fábrica y lo de la organización, en castellano y en inglés', async () => {
  // 🔴 rojo: la sección no muestra los lenguajes que ya conoce, las herramientas con su origen o las reglas; o falta un idioma.
  const con = await pantallaTec({ stack: { code_extensions: ['.ex'], test_runners: [GO_ORG, MIX], rules: { test_names: 'pascal' } } });
  const t = con.texto();
  for (const re of [/Python/, /Svelte/, /pytest/, /de fábrica/, /cambiada por tu organización/, /agregada por tu organización/, /incluida en el arnés · no se edita/, /Vitest/]) assert.match(t, re);
  assert.ok(con.todos().some((n) => n.tag === 'input' && n.attrs.value === '.ex'), 'la terminación de la organización');
  const regla = con.todos().find((n) => n.tag === 'select' && n.attrs['data-path'] === 'stack.rules.test_names');
  assert.strictEqual(regla.value, 'pascal');
  assert.ok(con.todos().some((n) => n.tag === 'select' && n.attrs['data-path'] === 'stack.rules.screen_test'));
  assert.ok(con.todos().some((n) => n.attrs['data-path'] === 'stack.rules.ui_language'));
  // las de la puerta no se cambian desde acá: «Reemplazar» dice cómo (el detalle, en T30b)
  assert.match(t, /Reemplazar/);
  const sin = await pantallaTec({});
  assert.match(sin.texto(), /no tenés que configurar nada/);
  const en = await pantallaTec({ stack: { test_runners: [MIX] } }, 'en');
  const te = en.texto();
  for (const re of [/built in/i, /added by your organization/i, /Ask your agent/]) assert.match(te, re);
  assert.doesNotMatch(te, /pantalla\./, 'ninguna clave sin traducir');
});

test('T29 SiteConfig_StackSection_ValidatesAndProposes @story-8.48 @ac-26 — el lector de las máquinas decide, y lo malo no se propone', async () => {
  // 🔴 rojo: un valor inválido llega al pedido, o el problema no dice cuál ni cómo corregirlo.
  const malo = ORG.revisar({ seccion: 'tecnologia', texto: ORG.formatJson(TR_BASE), borrador: { stack: { code_extensions: ['EX'] } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(malo.ok, false);
  assert.deepStrictEqual(malo.problems.map((p) => p.path), ['stack.code_extensions.0']);
  assert.match(malo.problems[0].message, /con punto y en minúsculas.*"\.ex"/);
  const bien = ORG.revisar({ seccion: 'tecnologia', texto: ORG.formatJson(TR_BASE), borrador: { stack: { code_extensions: ['.ex'] } }, lectores: { 'team-repos.js': TR } });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  // en la pantalla: la terminación nueva llega al lector tal cual, y vaciar todo saca la clave
  const p = await pantallaTec({});
  p.boton(/Agregar terminación/).on.click(); await p.esperar();
  p.todos().filter((n) => n.tag === 'input' && n.attrs['data-path'] === 'stack.code_extensions.0').pop().on.input({ target: { value: 'EX' } });
  assert.deepStrictEqual((await p.revisado()).stack, { code_extensions: ['EX'] });
  p.todos().filter((n) => n.tag === 'select' && n.attrs['data-path'] === 'stack.rules.test_names').pop().on.change({ target: { value: 'snake' } });
  assert.deepStrictEqual((await p.revisado()).stack.rules, { test_names: 'snake' });
  p.todos().filter((n) => n.tag === 'select' && n.attrs['data-path'] === 'stack.rules.test_names').pop().on.change({ target: { value: '' } });
  assert.strictEqual((await p.revisado()).stack.rules, undefined, 'sin regla, sin la clave');
  // lo que el lector rechaza se ve en la pantalla, junto al campo, en llano
  const conProblema = await pantallaTec({ stack: { code_extensions: ['EX'] } }, 'es', { problems: malo.problems });
  await conProblema.revisado();
  const err = conProblema.todos().filter((n) => n.attrs.class === 'err').map((n) => n.textContent).join(' | ');
  assert.match(err, /con punto y en minúsculas.*"\.ex"/, 'la pantalla dice cuál y cómo corregirlo');
});

test('T30 SiteConfig_FactoryRunner_ChangeAndRevert @story-8.48 @ac-28 — «Cambiar» trae la de fábrica, guardar la copia, volver la borra', async () => {
  // 🔴 rojo: el formulario llega vacío, la copia sale con otro nombre, «Volver» no la borra o falta el aviso del comando.
  const p = await pantallaTec({});
  const fila = p.todos().find((n) => n.attrs['data-runner'] === 'go');
  assert.ok(fila, 'go está en la tabla');
  const cambiar = (() => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(fila); return out.find((n) => n.tag === 'button' && /^Cambiar$/.test(n.textContent)); })();
  cambiar.on.click(); await p.esperar();
  const valor = (k) => (p.todos().filter((n) => n.attrs['data-path'] === `runner.${k}`).pop() || { attrs: {} });
  assert.match(valor('command').attrs.value, /^gotestsum /, 'el comando de fábrica');
  assert.strictEqual(valor('detect').attrs.value, 'go.mod');
  assert.match(p.texto(), /va a correr este comando en su computadora/);
  valor('command').on.input({ target: { value: 'go test -json ./... | go-junit-report > {results}/junit.xml' } });
  p.boton(/^Guardar$/).on.click(); await p.esperar();
  const guardado = (await p.revisado()).stack.test_runners;
  assert.strictEqual(guardado.length, 1);
  assert.strictEqual(guardado[0].name, 'go', 'misma nombre: reemplaza a la de fábrica');
  assert.match(guardado[0].command, /go-junit-report/);
  assert.match(p.texto(), /cambiada por tu organización/);
  p.boton(/Volver a la de fábrica/).on.click(); await p.esperar();
  assert.strictEqual((await p.revisado()).stack, undefined, 'sin la copia, `stack` vacío no se propone');
  // las cuatro que corre la puerta por dentro no tienen «Cambiar»: sólo «Reemplazar», que explica cómo
  const dotnet = p.todos().find((n) => n.attrs['data-runner'] === 'dotnet');
  const deDotnet = (() => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(dotnet); return out; })();
  assert.deepStrictEqual(deDotnet.filter((n) => n.tag === 'button').map((n) => n.textContent), ['Reemplazar'], '.NET sólo con «Reemplazar»');
});

test('T30b SiteConfig_RunnerTable_SameColumnsAndClearOrigin — todas las filas con las mismas columnas y el origen en palabras claras', async () => {
  // 🔴 rojo: las internas con una columna menos (la tabla queda corrida), las internas y las recetas con el mismo
  //    «de fábrica», o sin «Reemplazar» en las internas.
  const p = await pantallaTec({ stack: { test_runners: [MIX] } });
  const fila = (n) => p.todos().find((x) => x.attrs['data-runner'] === n);
  const celdas = (n) => (fila(n).hijos || []).filter((x) => x.tag === 'span');
  for (const n of ['dotnet', 'vitest', 'go', 'mix']) assert.strictEqual(celdas(n).length, 4, `${n}: nombre, archivo, origen y acción`);
  const origen = (n) => celdas(n)[2].textContent;
  assert.strictEqual(origen('dotnet'), 'incluida en el arnés · no se edita');
  assert.strictEqual(origen('go'), 'de fábrica · se puede cambiar');
  assert.strictEqual(origen('mix'), 'agregada por tu organización');
  // «Reemplazar» deja, en la fila, la frase para el agente (el detalle, en T30d)
  const reemplazar = (() => { const out = []; (function walk(x) { out.push(x); (x.hijos || []).forEach(walk); })(fila('dotnet')); return out.find((x) => x.tag === 'button'); })();
  assert.strictEqual(reemplazar.textContent, 'Reemplazar');
  assert.doesNotMatch(p.texto(), /quiero reemplazar la herramienta de pruebas/, 'plegado hasta que se toca');
  reemplazar.on.click(); await p.esperar();
  assert.match(p.texto(), /quiero reemplazar la herramienta de pruebas \.NET de mi proyecto/);
  // una de fábrica cambiada lo dice
  const cambiada = await pantallaTec({ stack: { test_runners: [{ name: 'go', detect: 'go.mod', command: 'go test ./...', results: { format: 'junit', path: '{results}/j.xml' } }] } });
  const celdasGo = (cambiada.todos().find((x) => x.attrs['data-runner'] === 'go').hijos || []).filter((x) => x.tag === 'span');
  assert.strictEqual(celdasGo[2].textContent, 'cambiada por tu organización');
  // y en inglés
  const en = await pantallaTec({}, 'en');
  const celdasEn = (n) => (en.todos().find((x) => x.attrs['data-runner'] === n).hijos || []).filter((x) => x.tag === 'span');
  assert.strictEqual(celdasEn('dotnet')[2].textContent, 'included in the harness · not editable');
  assert.strictEqual(celdasEn('go')[2].textContent, 'built in · can be changed');
});

test('SiteConfig_RepoFilter_AddFromOrgReposAndRemove — «Agregar un repo» elige de los repos de la organización, cada renglón tiene su filtro y su «Quitar»', async () => {
  // 🔴 rojo: no hay forma de sumar un renglón al filtro de cada repo, o hay que escribir la ruta del repo a mano.
  const NETFX = { name: 'netfx-vstest', label: '.NET Framework (vstest)', detect: 'packages.config', command: 'bash -c x', results: { format: 'trx', path: '{results}/**/*.trx' },
    repos: [{ repo: REPO_API, args: 'TestCategory=Unit' }] };
  const p = await pantallaTec({ stack: { test_runners: [NETFX] } });
  const de = (n) => { const out = []; (function walk(x) { out.push(x); (x.hijos || []).forEach(walk); })(n); return out; };
  de(p.todos().find((x) => x.attrs['data-runner'] === 'netfx-vstest')).find((x) => x.tag === 'button' && x.textContent === 'Cambiar').on.click(); await p.esperar();
  // el renglón que ya está tiene su «Quitar»; el selector ofrece sólo los que no están, por su nombre y sin escribir rutas
  assert.ok(p.todos().some((n) => n.tag === 'button' && n.textContent === 'Quitar' && n.attrs['aria-label'] === 'Quitar azure · acme/Prod/api'), 'el renglón de api con su «Quitar»');
  p.boton(/^Agregar un repo$/).on.click(); await p.esperar();
  const sel = p.todos().find((n) => n.tag === 'select' && n.attrs['data-path'] === 'runner.repos.nuevo');
  assert.ok(sel, 'el selector de repos');
  const opciones = sel.hijos.map((o) => o.textContent);
  assert.deepStrictEqual(opciones, ['Elegí un repo', 'azure · acme/Prod/web', 'github · acme/sitio'], 'api ya está: no se ofrece');
  sel.on.change({ target: { value: sel.hijos[1].attrs.value } }); await p.esperar();
  const campoWeb = p.todos().find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'azure · acme/Prod/web');
  assert.ok(campoWeb, 'el renglón nuevo con su recuadro de filtro');
  campoWeb.on.input({ target: { value: 'TestCategory=Smoke' } });
  p.todos().find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Quitar azure · acme/Prod/api').on.click(); await p.esperar();
  p.boton(/^Guardar$/).on.click(); await p.esperar();
  const guardada = (await p.revisado()).stack.test_runners[0];
  assert.deepStrictEqual(guardada.repos, [{ repo: REPO_WEB, args: 'TestCategory=Smoke' }]);
  // una herramienta sin renglones también deja agregar; sin repos de la organización, lo dice
  const q = await pantallaTec({});
  de(q.todos().find((x) => x.attrs['data-runner'] === 'go')).find((x) => x.tag === 'button' && x.textContent === 'Cambiar').on.click(); await q.esperar();
  assert.ok(q.boton(/^Agregar un repo$/), 'una de fábrica sin renglones también tiene «Agregar un repo»');
  q.boton(/^Agregar un repo$/).on.click(); await q.esperar();
  assert.ok(q.todos().some((n) => n.tag === 'select' && n.attrs['data-path'] === 'runner.repos.nuevo'), 'el selector, aunque no haya renglones');
  // sin repos de la organización para ofrecer, lo dice en vez de un selector vacío
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('tecnologia', { repo: 'perfil', borrador: {}, extras: { ...TEC_EXTRAS, repos: [], reposMotivo: 'no pude leer la lista de repos' } })], idioma: 'es', hash: '#seccion-tecnologia' });
  const todosR = () => de(r.creados.filter((n) => n.attrs.id === 'seccion-tecnologia').pop());
  de(todosR().find((x) => x.attrs['data-runner'] === 'go')).find((x) => x.tag === 'button' && x.textContent === 'Cambiar').on.click(); await q.esperar();
  todosR().filter((n) => n.tag === 'button' && n.textContent === 'Agregar un repo').pop().on.click(); await q.esperar();
  const textoR = todosR().map((n) => n.textContent || '').join(' | ');
  assert.match(textoR, /No hay más repos de la organización para agregar \(no pude leer la lista de repos\)/);
  assert.ok(!todosR().some((n) => n.tag === 'select' && n.attrs['data-path'] === 'runner.repos.nuevo'), 'sin selector vacío');
  // el selector abierto en una herramienta no aparece abierto al cambiar otra
  const z = await pantallaTec({ stack: { test_runners: [NETFX] } });
  de(z.todos().find((x) => x.attrs['data-runner'] === 'netfx-vstest')).find((x) => x.tag === 'button' && x.textContent === 'Cambiar').on.click(); await z.esperar();
  z.boton(/^Agregar un repo$/).on.click(); await z.esperar();
  de(z.todos().find((x) => x.attrs['data-runner'] === 'go')).find((x) => x.tag === 'button' && x.textContent === 'Cambiar').on.click(); await z.esperar();
  assert.ok(!z.todos().some((n) => n.tag === 'select' && n.attrs['data-path'] === 'runner.repos.nuevo'), 'en Go, el selector cerrado');
  assert.ok(z.boton(/^Agregar un repo$/), 'y su botón a la vista');
  // un repo ya usado con %20 en el nombre (copiado de la web) no se ofrece otra vez
  const conEspacio = { platform: 'azure', org: 'acme', project: 'Proyecto Uno', repo: 'forms' };
  const y = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('tecnologia', { repo: 'perfil', borrador: { stack: { test_runners: [{ ...NETFX, repos: [{ repo: { ...conEspacio, project: 'Proyecto%20Uno' }, args: '' }] }] } }, extras: { ...TEC_EXTRAS, repos: [conEspacio] } })], idioma: 'es', hash: '#seccion-tecnologia' });
  const todosY = () => de(y.creados.filter((n) => n.attrs.id === 'seccion-tecnologia').pop());
  de(todosY().find((x) => x.attrs['data-runner'] === 'netfx-vstest')).find((x) => x.tag === 'button' && x.textContent === 'Cambiar').on.click(); await q.esperar();
  todosY().filter((n) => n.tag === 'button' && n.textContent === 'Agregar un repo').pop().on.click(); await q.esperar();
  assert.match(todosY().map((n) => n.textContent || '').join(' | '), /No hay más repos de la organización para agregar/, 'el de %20 cuenta como ya usado');
  const en = await pantallaTec({ stack: { test_runners: [NETFX] } }, 'en');
  de(en.todos().find((x) => x.attrs['data-runner'] === 'netfx-vstest')).find((x) => x.tag === 'button' && x.textContent === 'Change').on.click(); await en.esperar();
  assert.ok(en.boton(/^Add a repo$/), 'en inglés');
});

test('Config_ReposDeLaOrganizacion_DeLosLectoresDelSitio — los de la revisión de dependencias (con la organización del repo de operaciones) y los que nombra team-repos.json, sin repetir', async () => {
  // 🔴 rojo: el selector no tiene de dónde sacar los repos, o mezcla una entrada mal escrita.
  const ops = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': { repos: [
    { producto: 'A', ruta: 'A/Front', ado: 'Prod/web', tipo: 'npm' },
    { producto: 'B', ruta: 'B/x', github: 'acme/sitio', tipo: 'npm' },
    { producto: 'C', ruta: 'C/x', ado: 'malformado', tipo: 'npm' },
    { producto: 'D', ruta: 'D/x', ado: 'Prod/web', tipo: 'dotnet' },
  ] } });
  const perfil = clon({ 'team-repos.json': { ...TR_BASE, merge_suites: { repos: [{ repo: REPO_API, rule: 'automatico' }] } }, 'team-layer.json': { requires: { harness: `>= ${ORG.TEAM_REPOS_SINCE}` } } });
  const remotos = { operaciones: { platform: 'azure', org: 'acme', project: 'Ops', repo: 'ops', web: 'https://dev.azure.example/acme/Ops/_git/ops' } };
  await conPestana({ fuentes: fuentesCon({ ops, perfil }), env: { SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: ['tok', 'perfil'].join('-') }, opciones: { remotos } }, async ({ h, entrar }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    const tec = r.secciones.find((s) => s.id === 'tecnologia');
    const claves = tec.extras.repos.map((x) => [x.platform, x.org, x.project || '', x.repo].join('/')).sort();
    assert.deepStrictEqual(claves, ['azure/acme/Prod/api', 'azure/acme/Prod/web', 'github/acme//harness', 'github/acme//ops', 'github/acme//profile', 'github/acme//sitio'].sort());
    // las terminaciones que ya reconoce, del lector del árbol (code-files.js), no escritas en el sitio
    assert.deepStrictEqual([tec.extras.reconocidas, tec.extras.reconocidasMotivo], [CODE_FILES.byLanguage(), null]);
    // la entrada «C» (ado sin la forma proyecto/repo) no se ofrece, y se dice
    assert.strictEqual(tec.extras.reposMotivo, '1 entrada de repos.json no nombra un repo («ado» o «github») y no se ofrece');
  });
  // sin copia de operaciones, o con la lista ilegible: lo dice, y ofrece los de team-repos.json
  const opsRota = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': '{ roto' });
  await conPestana({ fuentes: fuentesCon({ ops: opsRota, perfil }), env: { SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: ['tok', 'perfil'].join('-') }, opciones: { remotos } }, async ({ h, entrar }) => {
    const tec = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'tecnologia');
    assert.match(tec.extras.reposMotivo, /repos\.json\) no se pudo leer: sólo se ofrecen los repos que nombra team-repos\.json/);
    assert.ok(tec.extras.repos.some((x) => x.repo === 'api'), 'los de team-repos.json, igual');
  });
  await conPestana({ fuentes: fuentesCon({ perfil }), env: { SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: ['tok', 'perfil'].join('-') }, opciones: { remotos } }, async ({ h, entrar }) => {
    const tec = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'tecnologia');
    assert.match(tec.extras.reposMotivo || '', /todavía no hay copia del repo de operaciones/);
  });
});

test('T30c SiteConfig_OrgRunner_LabelAndRepoFiltersSurviveChange — el nombre para personas, el filtro de cada repo a la vista y conservado al guardar', async () => {
  // 🔴 rojo: la fila o el formulario muestran el id en vez del nombre; el formulario no muestra el filtro de un repo; o
  //    «Guardar» pierde `repos`/`args_default` (la máquina volvería a correr sin el filtro).
  const NETFX = {
    name: 'netfx-vstest', label: '.NET Framework (vstest)', detect: 'packages.config', detect_depth: 1, command: 'bash -c x', results: { format: 'trx', path: '{results}/**/*.trx' },
    args_default: 'TestCategory!=Slow',
    repos: [{ repo: { platform: 'azure', org: 'acme', project: 'Prod', repo: 'api' }, args: 'TestCategory=Unit' }],
  };
  const p = await pantallaTec({ stack: { test_runners: [NETFX] } });
  const fila = p.todos().find((x) => x.attrs['data-runner'] === 'netfx-vstest');
  assert.strictEqual((fila.hijos || []).filter((x) => x.tag === 'span')[0].textContent, '.NET Framework (vstest)', 'la fila con el nombre para personas');
  const cambiar = (() => { const out = []; (function walk(x) { out.push(x); (x.hijos || []).forEach(walk); })(fila); return out.find((x) => x.tag === 'button' && x.textContent === 'Cambiar'); })();
  cambiar.on.click(); await p.esperar();
  assert.match(p.texto(), /Cambiar la herramienta \.NET Framework \(vstest\)/);
  const campoDe = (k) => p.todos().filter((n) => n.attrs['data-path'] === `runner.${k}`).pop();
  assert.ok(campoDe('repos.0.args'), 'el filtro del repo, a la vista');
  assert.strictEqual(campoDe('repos.0.args').attrs.value, 'TestCategory=Unit');
  assert.match(p.texto(), /azure · acme\/Prod\/api/, 'el repo de ese filtro, con su nombre');
  assert.strictEqual(campoDe('args_default').attrs.value, 'TestCategory!=Slow');
  // la cobertura dice que es un formato
  assert.ok(p.todos().some((n) => n.tag === 'option' && n.textContent === 'Cobertura (formato XML)'), 'la opción «Cobertura» aclara que es un formato');
  // guardar sin tocar el filtro lo conserva entero; editarlo cambia sólo el args
  p.boton(/^Guardar$/).on.click(); await p.esperar();
  assert.deepStrictEqual((await p.revisado()).stack.test_runners[0], NETFX, 'guardar sin cambios no pierde nada');
  cambiar.on.click(); await p.esperar();
  campoDe('repos.0.args').on.input({ target: { value: '(TestCategory=Unit|TestCategory=Component)&TestCategory!=PendingSeed' } });
  p.boton(/^Guardar$/).on.click(); await p.esperar();
  const guardada = (await p.revisado()).stack.test_runners[0];
  assert.deepStrictEqual(guardada.repos, [{ repo: NETFX.repos[0].repo, args: '(TestCategory=Unit|TestCategory=Component)&TestCategory!=PendingSeed' }]);
  assert.strictEqual(guardada.args_default, 'TestCategory!=Slow');
  assert.strictEqual(guardada.label, '.NET Framework (vstest)');
});

test('T30a SiteConfig_AskYourAgent_CopiesPhrase @story-8.48 @ac-36 — «Pedíselo a tu agente» deja la frase y la guía dice qué hace el agente', async () => {
  // 🔴 rojo: el botón no deja la frase a mano, o la guía no tiene la sección que el agente sigue.
  const p = await pantallaTec({});
  // el portapapeles del navegador, de prueba: la frase tiene que llegar ahí
  const antes = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let copiado = null;
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: (t) => { copiado = t; return Promise.resolve(); } } }, configurable: true, writable: true });
  try {
    p.boton(/Pedíselo a tu agente/).on.click(); await p.esperar();
  } finally {
    if (antes) Object.defineProperty(globalThis, 'navigator', antes); else delete globalThis.navigator;
  }
  // la frase lleva al agente a la receta: nombra la sección de la guía
  assert.strictEqual(copiado, 'configurá las pruebas de mi proyecto en la configuración del arnés (la receta está en la sección «Tu tecnología» de guides/organization-site.md del arnés)');
  assert.match(p.texto(), /configurá las pruebas de mi proyecto en la configuración del arnés \(la receta está en la sección «Tu tecnología»/);
  assert.match(p.texto(), /después la herramienta aparece en esta lista/i);
  const guia = fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.md'), 'utf8');
  const sec = guia.split(/\n### Tu tecnología\n/)[1];
  assert.ok(sec, 'la guía tiene §Tu tecnología');
  assert.match(sec, /team-repos\.js/);
  assert.match(sec, /archivo que la detecta|detect/);
  assert.match(fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.en.md'), 'utf8'), /\n### Your technology\n/);
});

test('Config_ParaQueSirve_EnCadaSeccion — cada sección dice para qué sirve y cuándo tocarla, en las dos lenguas, y se ve en su encabezado', async () => {
  // 🔴 rojo: una persona que entra por primera vez no sabe para qué es una sección ni si tiene que tocarla.
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const s of ORG.SECCIONES) for (const idioma of ['es', 'en']) {
    const t = textos.t(idioma, `pantalla.para.${s.id}`);
    assert.ok(t && t !== `pantalla.para.${s.id}`, `${idioma} ${s.id} sin «para qué»`);
    assert.match(t, idioma === 'es' ? /^Para qué: .*(Cuándo tocarla|No hace falta tocar nada)/ : /^What for: .*(When to change it|Nothing to change)/, `${idioma} ${s.id}`);
  }
  const p = await pantallaTec({});
  const para = p.todos().find((n) => n.tag === 'p' && /\bpara\b/.test(n.attrs.class || ''));
  assert.ok(para && para.textContent === textos.t('es', 'pantalla.para.tecnologia'), 'en el encabezado de la sección');
});

test('SiteConfig_TerminacionesQueReconoce_YaLaReconoce — «Ver las terminaciones que ya reconoce» las muestra por lenguaje, del lector; sumar una que ya está avisa', async () => {
  // 🔴 rojo: el renglón gris nombra lenguajes pero no dice qué terminaciones cuenta como código, y sumar «.cs» no avisa.
  const p = await pantallaTec({});
  const det = p.todos().find((n) => n.tag === 'details' && n.attrs['data-reconocidas'] !== undefined);
  assert.ok(det, 'un desplegable');
  const textoDet = (function t(x) { return [x.textContent || '', ...(x.hijos || []).map(t)].join(' '); })(det);
  assert.match(textoDet, /Ver las terminaciones que ya reconoce/);
  for (const g of CODE_FILES.byLanguage()) {
    assert.ok(textoDet.includes(g.language), `el lenguaje ${g.language}`);
    for (const e of g.exts) assert.ok(textoDet.includes(e), `la terminación ${e}`);
  }
  // sumar una que ya reconoce avisa mientras se escribe; una nueva, no
  p.boton(/Agregar terminación/).on.click(); await p.esperar();
  const campo = p.todos().filter((n) => n.tag === 'input' && n.attrs['data-path'] === 'stack.code_extensions.0').pop();
  campo.on.input({ target: { value: '.cs' } });
  const aviso = () => p.todos().find((n) => n.attrs['data-ya-reconoce'] !== undefined);
  assert.match(aviso().textContent, /\.cs: ya la reconoce/);
  campo.on.input({ target: { value: '.ex' } });
  assert.strictEqual(aviso().textContent, '');
  // sin la lista (un árbol que no la trae), lo dice en vez de un desplegable vacío
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('tecnologia', { repo: 'perfil', borrador: {}, extras: { ...TEC_EXTRAS, reconocidas: null, reconocidasMotivo: 'no pude leer la lista de terminaciones (x)' } })], idioma: 'en', hash: '#seccion-tecnologia' });
  const todosR = []; (function walk(x) { todosR.push(x); (x.hijos || []).forEach(walk); })(r.creados.filter((n) => n.attrs.id === 'seccion-tecnologia').pop());
  assert.ok(!todosR.some((n) => n.tag === 'details' && n.attrs['data-reconocidas'] !== undefined), 'sin lista, sin desplegable');
  assert.ok(todosR.some((n) => n.attrs['data-reconocidas-motivo'] !== undefined && /no pude leer la lista de terminaciones/.test(n.textContent)), 'y dice por qué');
  // sin la tabla de fábrica tampoco se rompe: el aviso de «no pude mostrar las herramientas» sigue saliendo
  const sinFabrica = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('tecnologia', { repo: 'perfil', borrador: {}, extras: { ...TEC_EXTRAS, fabrica: null, motivo: 'sin tabla' } })], idioma: 'es', hash: '#seccion-tecnologia' });
  const todosF = []; (function walk(x) { todosF.push(x); (x.hijos || []).forEach(walk); })(sinFabrica.creados.filter((n) => n.attrs.id === 'seccion-tecnologia').pop());
  assert.ok(todosF.some((n) => /No pude mostrar las herramientas de fábrica/.test(n.textContent || '')), 'el aviso de la tabla de fábrica');
});

test('T30d SiteConfig_ReplaceBuiltIn_CopiesPhraseForThatTool — «Reemplazar» de una incluida deja la frase armada para esa herramienta y qué pasa después', async () => {
  // 🔴 rojo: «Reemplazar» sólo despliega una explicación, o la frase no nombra la herramienta y su archivo.
  const antes = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const copiado = [];
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: (t) => { copiado.push(t); return Promise.resolve(); } } }, configurable: true, writable: true });
  try {
    for (const [idioma, frase, despues] of [
      ['es', 'quiero reemplazar la herramienta de pruebas Node (node --test) de mi proyecto por una receta propia en la configuración del arnés, detectada por package.json (la receta está en la sección «Tu tecnología» de guides/organization-site.md del arnés)',
        'El agente arma el pull request, lo aprueba un admin y desde la próxima ejecución se usa la tuya.'],
      ['en', 'I want to replace the Node (node --test) test tool in my project with our own recipe in the harness configuration, detected by package.json (the recipe is in the «Your technology» section of the harness guides/organization-site.en.md)',
        'The agent builds the request, an admin approves it, and from the next execution on yours is used.'],
    ]) {
      const p = await pantallaTec({}, idioma);
      const fila = p.todos().find((n) => n.attrs['data-runner'] === 'node');
      const deFila = []; (function walk(x) { deFila.push(x); (x.hijos || []).forEach(walk); })(fila);
      deFila.find((n) => n.tag === 'button').on.click(); await p.esperar();
      assert.strictEqual(copiado.pop(), frase, `${idioma}: la frase copiada nombra la herramienta y su archivo`);
      const msg = p.todos().find((n) => n.attrs['data-reemplazar'] === 'node');
      assert.ok(msg, `${idioma}: la frase queda a la vista debajo de la fila`);
      assert.ok(p.texto().includes('«' + frase + '»'), `${idioma}: la frase, entera`);
      assert.ok(p.texto().includes(despues), `${idioma}: qué pasa después`);
    }
  } finally {
    if (antes) Object.defineProperty(globalThis, 'navigator', antes); else delete globalThis.navigator;
  }
  // .NET: dos archivos que la detectan, sin el agregado entre paréntesis
  const q = await pantallaTec({});
  const filaNet = q.todos().find((n) => n.attrs['data-runner'] === 'dotnet');
  const deNet = []; (function walk(x) { deNet.push(x); (x.hijos || []).forEach(walk); })(filaNet);
  deNet.find((n) => n.tag === 'button').on.click(); await q.esperar();
  assert.match(q.texto(), /herramienta de pruebas \.NET de mi proyecto .* detectada por \.sln, \.csproj \(la receta/);
  // sin portapapeles, la frase igual queda a la vista; un segundo clic no la pliega
  const sinPortapapeles = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  delete globalThis.navigator;
  try {
    const z = await pantallaTec({});
    const filaJest = z.todos().find((n) => n.attrs['data-runner'] === 'jest');
    const deJest = []; (function walk(x) { deJest.push(x); (x.hijos || []).forEach(walk); })(filaJest);
    const b = deJest.find((n) => n.tag === 'button');
    b.on.click(); await z.esperar();
    assert.match(z.texto(), /herramienta de pruebas Jest de mi proyecto/, 'sin portapapeles, la frase a la vista');
    const filaJest2 = z.todos().find((n) => n.attrs['data-runner'] === 'jest');
    const deJest2 = []; (function walk(x) { deJest2.push(x); (x.hijos || []).forEach(walk); })(filaJest2);
    deJest2.find((n) => n.tag === 'button').on.click(); await z.esperar();
    assert.match(z.texto(), /herramienta de pruebas Jest de mi proyecto/, 'el segundo clic la deja a la vista');
  } finally { if (sinPortapapeles) Object.defineProperty(globalThis, 'navigator', sinPortapapeles); }
});

test('E1 SiteConfig_TuTecnologia_RendersInPage @story-8.48 @ac-25 @ac-28 @ac-36 — la sección en su pestaña, en Repos, de punta a punta', async () => {
  // 🔴 rojo: la sección no está en «Repos» o el recorrido se corta.
  const r = await pantallaConPestanas({ secciones: [...TODAS, 'tecnologia'].map((id) => SEC(id, id === 'tecnologia' ? { repo: 'perfil', extras: TEC_EXTRAS } : {})) });
  const panel = r.panelDe('seccion-tecnologia');
  assert.strictEqual((panel || { attrs: {} }).attrs.id, 'pestana-repos');
  const orden = []; const walk = (x) => { if (/^seccion-/.test(x.attrs.id || '')) orden.push(x.attrs.id); (x.hijos || []).forEach(walk); }; walk(panel);
  assert.deepStrictEqual(orden.slice(orden.indexOf('seccion-paridad'), orden.indexOf('seccion-paridad') + 2), ['seccion-paridad', 'seccion-tecnologia']);
  const p = await pantallaTec({ stack: { test_runners: [MIX] } });
  const carga = p.todos().find((n) => n.attrs['data-runner'] === 'mix');
  assert.ok(carga, 'la agregada por la organización se ve');
  assert.ok(p.boton(/^Borrar esta herramienta$/), 'y se puede borrar');
  // el recorrido: cambiar una de fábrica (llega llena, con el aviso del comando), guardarla, y volver a la de fábrica
  const goFila = p.todos().find((n) => n.attrs['data-runner'] === 'go');
  const deGo = []; (function walk(x) { deGo.push(x); (x.hijos || []).forEach(walk); })(goFila);
  deGo.find((n) => n.tag === 'button' && n.textContent === 'Cambiar').on.click(); await p.esperar();
  assert.match(p.texto(), /va a correr este comando en su computadora/);
  assert.ok(p.todos().some((n) => n.attrs['data-path'] === 'runner.command' && /^gotestsum /.test(n.attrs.value)), 'el formulario llega lleno');
  p.boton(/^Guardar$/).on.click(); await p.esperar();
  assert.deepStrictEqual((await p.revisado()).stack.test_runners.map((x) => x.name), ['mix', 'go']);
  p.boton(/Volver a la de fábrica/).on.click(); await p.esperar();
  assert.deepStrictEqual((await p.revisado()).stack.test_runners.map((x) => x.name), ['mix'], 'volver deja la agregada');
  p.boton(/Pedíselo a tu agente/).on.click(); await p.esperar();
  assert.match(p.texto(), /configurá las pruebas de mi proyecto/);
  // revisado y bien escrito: la pantalla dice que no se aplica solo, que se abre un pedido que alguien aprueba
  const q = await pantallaTec({ stack: { code_extensions: ['.ex'] } }, 'es', { texto: '{}\n', proponer: { perfil: { habilitado: true } } });
  await q.revisado();
  assert.match(q.texto(), /Se abre un pull request en .*Entra cuando alguien lo aprueba/);
});

// ── Personas: un renglón por persona ─────────────────────────────────────────────────────────────────────────────────
const SEIS = [
  { role: 'maintainer', emails: ['ana@acme.example', 'ana@casa.example'] },
  { role: 'maintainer', emails: ['bruno@acme.example'] },
  { role: 'dev', emails: ['carla@acme.example', 'carla@lab.example', 'c@viejo.example'] },
  { role: 'dev', emails: ['dario@acme.example'] },
  { role: 'dev', emails: ['elena@acme.example', 'elena@casa.example'] },
  { role: 'dev', emails: ['fede@acme.example'] },
];
const seccionSitio = (access, { problems = [], soloLectura = false } = {}) => ({ id: 'sitio', titulo: 'sitio', repo: 'operaciones', archivo: 'operations.json', estado: 'cargado', soloLectura, motivo: soloLectura ? 'sólo lectura' : null,
  borrador: { site: { access: clon2(access), refresh_minutes: 20 } }, problems, avisos: [], extras: { conAcceso: true } });
function clon2(v) { return JSON.parse(JSON.stringify(v)); }
/** La sección Personas sobre la pantalla falsa: sus renglones y lo que viaja al revisar. */
async function personas(access, opciones) {
  const p = await pantallaFalsa([seccionSitio(access, opciones)], { '/api/config/revisar': () => ({ ok: true, texto: '', diferencias: [] }) });
  assert.strictEqual(p.error, null);
  const de = (n, clase) => p.todo(n).filter((x) => String(x.attrs.class || '').split(' ').includes(clase));
  const renglones = () => de(p.sec('sitio'), 'persona');
  const revisado = async () => { await p.click('Revisar cambios', 'sitio'); return p.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop().cuerpo.borrador.site.access; };
  return { ...p, de, renglones, revisado };
}

test('T1 Personas_UnRenglonPorPersona @story-2.56 @ac-1', async () => {
  const p = await personas(SEIS);
  const r = p.renglones();
  assert.strictEqual(r.length, 6, 'un renglón por persona');
  r.forEach((fila, i) => {
    const sel = p.todo(fila).filter((n) => n.tag === 'select');
    assert.strictEqual(sel.length, 1, `renglón ${i}: un selector de rol`);
    assert.deepStrictEqual(sel[0].hijos.map((o) => o.attrs.value), ['maintainer', 'dev']);
    assert.strictEqual(sel[0].value, SEIS[i].role);
    const etiquetas = p.de(fila, 'correo');
    assert.deepStrictEqual(etiquetas.map((e) => p.todo(e).map((n) => n.textContent).join('')).map((t) => t.replace('✕', '')), SEIS[i].emails, `renglón ${i}: una etiqueta por correo`);
    etiquetas.forEach((e) => assert.strictEqual(p.de(e, 'chip-x').length, 1, 'cada etiqueta con su ×'));
    assert.strictEqual(p.de(fila, 'sumar').length, 1, 'un +');
    assert.strictEqual(p.de(fila, 'quitar-persona').length, 1, 'la × de la persona');
    assert.strictEqual(p.todo(fila).filter((n) => n.tag === 'input').length, 0, 'un correo escrito no es un campo');
  });
  assert.ok(p.todo(p.sec('sitio')).some((n) => n.tag === 'button' && n.textContent === '+ Agregar persona'));
});

test('T2 Personas_SumarYSacar @story-2.56 @ac-2', async () => {
  // el +: un campo para escribir; lo escrito se guarda al tipear y viaja al revisar
  let p = await personas(SEIS);
  p.de(p.renglones()[1], 'sumar')[0].on.click({});
  await new Promise((r) => setImmediate(r));
  const campo = p.todo(p.renglones()[1]).find((n) => n.tag === 'input');
  assert.ok(campo, 'el + abre un campo');
  campo.on.input({ target: { value: 'bruno@casa.example' } });
  let esperado = clon2(SEIS); esperado[1].emails.push('bruno@casa.example');
  assert.deepStrictEqual(await p.revisado(), esperado, 'sumar un correo');
  // la × de una etiqueta saca sólo ese correo
  p = await personas(SEIS);
  p.de(p.de(p.renglones()[2], 'correo')[1], 'chip-x')[0].on.click({});
  esperado = clon2(SEIS); esperado[2].emails.splice(1, 1);
  assert.deepStrictEqual(await p.revisado(), esperado, 'sacar un correo');
  // la × de la persona la saca entera
  p = await personas(SEIS);
  p.de(p.renglones()[3], 'quitar-persona')[0].on.click({});
  esperado = clon2(SEIS); esperado.splice(3, 1);
  assert.deepStrictEqual(await p.revisado(), esperado, 'sacar a la persona');
  // el rol cambia sólo esa entrada
  p = await personas(SEIS);
  p.todo(p.renglones()[5]).find((n) => n.tag === 'select').on.change({ target: { value: 'maintainer' } });
  esperado = clon2(SEIS); esperado[5].role = 'maintainer';
  assert.deepStrictEqual(await p.revisado(), esperado, 'cambiar el rol');
});

test('T3 Personas_LaNuevaEsDev @story-2.56 @ac-3', async () => {
  const p = await personas(SEIS);
  await p.click('+ Agregar persona', 'sitio');
  const r = p.renglones();
  assert.strictEqual(r.length, 7);
  assert.strictEqual(p.todo(r[6]).find((n) => n.tag === 'select').value, 'dev', 'nace Dev, el de menor permiso');
  const campos = p.todo(r[6]).filter((n) => n.tag === 'input');
  assert.strictEqual(campos.length, 1, 'con el campo del correo listo');
  assert.strictEqual(campos[0].attrs.value, '');
  assert.deepStrictEqual((await p.revisado())[6], { role: 'dev', emails: [''] });
});

test('T4 Personas_SinTocarNadaNoCambia @story-2.56 @ac-4', async () => {
  const p = await personas(SEIS);
  const va = await p.revisado();
  assert.deepStrictEqual(va, SEIS);
  assert.strictEqual(JSON.stringify(va), JSON.stringify(SEIS), 'mismo orden y mismas claves');
});

test('T5 Personas_TodoProblemaEnSuRenglon @story-2.56 @ac-5', async () => {
  const access = clon2(SEIS); access[4].emails[1] = 'elena-casa.example';
  const problems = [
    { path: 'site.access.4.emails.1', message: 'no es un correo' },
    { path: 'site.access.3.emails', message: 'hace falta al menos un correo' },
    { path: 'site.access.2.role', message: 'el rol es maintainer o dev' },
    { path: 'site.access.1.color', message: 'clave desconocida color' },
  ];
  const p = await personas(access, { problems });
  const r = p.renglones();
  const texto = (fila) => p.todo(fila).map((n) => n.textContent).join(' | ');
  const mala = p.de(r[4], 'correo')[1];
  assert.ok(String(mala.attrs.class).split(' ').includes('bad'), 'el correo mal escrito, en rojo');
  assert.match(texto(r[4]), /elena-casa\.example: no es un correo/);
  // el mensaje que ya nombra el correo (el del servidor: «x» no es un correo) no lo repite
  const yaLoDice = await personas(access, { problems: [{ path: 'site.access.4.emails.1', message: '«elena-casa.example» no es un correo' }] });
  const err = yaLoDice.de(yaLoDice.renglones()[4], 'err').map((n) => n.textContent);
  assert.deepStrictEqual(err, ['«elena-casa.example» no es un correo'], 'sin el correo dos veces');
  assert.match(texto(r[3]), /hace falta al menos un correo/);
  assert.match(texto(r[2]), /el rol es maintainer o dev/);
  assert.match(texto(r[1]), /clave desconocida color/, 'también una clave desconocida de la entrada');
  assert.doesNotMatch(texto(r[0]), /no es un correo|clave desconocida/);
  // un correo recién sumado (vacío, todavía un campo) con su problema: el campo en rojo y el mensaje en el renglón
  const conVacio = clon2(SEIS); conVacio[0].emails.push('');
  const v = await personas(conVacio, { problems: [{ path: 'site.access.0.emails.2', message: 'el correo está vacío' }] });
  const campoVacio = v.todo(v.renglones()[0]).find((n) => n.tag === 'input');
  assert.ok(String(campoVacio.attrs.class).split(' ').includes('bad'), 'el campo vacío con problema, en rojo');
  assert.match(v.todo(v.renglones()[0]).map((n) => n.textContent).join(' | '), /correo: el correo está vacío/);
  // una entrada que no es una persona, o con correos que no son una lista: la sección se dibuja igual y lo dice en su
  // renglón (sin eso, la pantalla se caería y la sección quedaría vacía sin aviso)
  for (const rara of ['pepe', null, { role: 'dev', emails: 'suelto@acme.example' }]) {
    const q = await personas([SEIS[0], rara, SEIS[1]]);
    const filas = q.renglones();
    assert.strictEqual(filas.length, 3, `${JSON.stringify(rara)}: los tres renglones`);
    assert.match(q.todo(filas[1]).map((n) => n.textContent).join(' | '), /renglón de la lista está mal armado|correos de esta persona están mal escritos en el archivo/, JSON.stringify(rara));
    assert.strictEqual(q.de(filas[1], 'quitar-persona').length, 1, 'se puede quitar');
    assert.deepStrictEqual(await q.revisado(), [SEIS[0], rara, SEIS[1]], 'dibujarla no la cambia');
  }
});

test('T6 Personas_TextosEnLosDosIdiomas @story-2.56 @ac-7', () => {
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const k of ['pantalla.correos', 'pantalla.quitarCorreo', 'pantalla.agregarCorreoUno', 'pantalla.quitarPersona']) {
    assert.notStrictEqual(t('es', k), k, `${k} en castellano`);
    assert.notStrictEqual(t('en', k), k, `${k} en inglés`);
    assert.notStrictEqual(t('en', k), t('es', k), `${k} distinto en cada idioma`);
    assert.ok(ORG.pantalla().includes(`'${k}'`), `${k} lo usa la pantalla`);
  }
});

test('T7 Personas_HojaConTemaYTelefono @story-2.56 @ac-6 @ac-7', () => {
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  const reglas = css.match(/[^{}]*\.(personas|persona|correo|chip-x|sumar|quitar-persona)\b[^{}]*\{[^{}]*\}/g) || [];
  assert.ok(reglas.length >= 5, `las reglas de la tabla (${reglas.length})`);
  for (const r of reglas) assert.doesNotMatch(r.slice(r.indexOf('{')), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, `sin colores fijos: ${r.trim().slice(0, 80)}`);
  const tel = /@media \(max-width:640px\)\{([\s\S]*?)\n\}/.exec(css);
  assert.ok(tel && /\.personas/.test(tel[1]), 'el teléfono baja el renglón a dos líneas');
});

test('T10 Personas_SoloLecturaYLaT6 @story-2.56 @ac-9', async () => {
  const p = await personas(SEIS, { soloLectura: true });
  const tabla = p.de(p.sec('sitio'), 'personas')[0];
  assert.ok(tabla, 'la tabla dibujada');
  const agregar = p.todo(p.sec('sitio')).find((n) => n.tag === 'button' && n.textContent === '+ Agregar persona');
  const controles = [...p.todo(tabla).filter((n) => ['select', 'button', 'input'].includes(n.tag)), agregar];
  assert.ok(controles.length >= 6 * 3, `los controles de la tabla (${controles.length})`);
  for (const c of controles) assert.strictEqual(c.attrs.disabled, 'disabled', `${c.tag} ${c.textContent} apagado`);
});

test('T11 Personas_TextosDelDuenoEnIngles @story-2.56 @ac-10', () => {
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const MS = require(path.join(ROOT, 'scripts', 'site', 'auth-providers', 'microsoft.js'));
  assert.strictEqual(t('en', 'pantalla.laListaDeQuienEntra'), 'The list of who gets in and what they see: Maintainers see this tab and propose changes; devs see only their own work. If you remove yourself, you lose access once the change is applied.');
  assert.strictEqual(t('en', 'pantalla.conQueSeEntra') + MS.TEXTOS['proveedor.microsoftInquilino'].en + t('en', 'pantalla.estoSeCambiaEnLa'),
    "Sign-in: Microsoft accounts from the organization's directory (one tenant, including guests). You change this in the installation, not here.");
  assert.strictEqual(t('en', 'pantalla.nadieEntraSiNoEsta'), 'Only people on this list can sign in. Each person can use any of their emails and sees the same thing.');
  // el castellano no cambia
  assert.strictEqual(t('es', 'pantalla.laListaDeQuienEntra'), 'La lista de quién entra y qué ve: quienes mantienen ven esta pestaña y proponen cambios; los programadores ven lo suyo. Si te sacás de la lista, perdés el acceso cuando se apruebe.');
  assert.strictEqual(t('es', 'pantalla.conQueSeEntra') + MS.TEXTOS['proveedor.microsoftInquilino'].es + t('es', 'pantalla.estoSeCambiaEnLa'),
    'Con qué se entra: Microsoft, con las cuentas del directorio de la organización (un solo inquilino, con sus invitados). Esto se cambia en la instalación, no acá.');
  assert.strictEqual(t('es', 'pantalla.nadieEntraSiNoEsta'), 'Nadie entra si no está acá. Cada persona entra con cualquiera de sus correos y ve lo mismo.');
});

// ── Modelos, Repos e Integraciones en renglones ─────────────────────────────────────────────────────────────────
const MOD_JS = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'models.js'));
const MOD_DEFAULTS = MOD_JS.DEFAULTS;
/** El mismo `models` con cada modelo de Claude pasado a su nivel (lo que la pantalla muestra y propone). */
const enNiveles = (v) => (typeof v === 'string' ? (MOD_JS.levelOf(v) || v) : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'fable_question' || k === 'mandatory_ceiling' ? x : enNiveles(x)])) : v);
const AZR = (project, repo) => ({ platform: 'azure', org: 'acme', project, repo });
const MODELOS_2 = { reviewers_reloop: 'haiku', adversarial: { heavy: 'fable' }, session: { heavy: 'opus' },
  reviewer: { 'tycon-silent-failure-hunter': 'opus', 'tycon-spec-first-checker': 'sonnet' }, mandatory_ceiling: true, ceiling: 'opus' };
const SUITES_5 = { default: 'siempre-en-la-maquina', repos: [
  { repo: AZR('Cobranzas', 'CobranzasBackend'), rule: 'automatico', full_tests_pipeline: 'Cobranzas/pruebas-completas' },
  { repo: AZR('Cobranzas', 'CobranzasFormularios'), full_tests_pipeline: 'Cobranzas/formularios-completas' },
  { repo: GH('portal-clientes'), rule: 'confiar-en-el-servidor', full_tests_pipeline: 'full-tests' },
  { repo: AZR('Plataforma', 'herramientas-internas-del-equipo-de-plataforma-con-un-nombre-muy-largo'), rule: 'automatico' },
  { repo: GH('sitio-publico'), rule: 'confiar-en-el-servidor' },
] };
const INTEG = { clockify: true, engram: true, codex: 'detect', nightly: false };
const SIN_PIPE = { automatico: 'machine', 'siempre-en-la-maquina': 'machine', 'confiar-en-el-servidor': 'server-if-any-check' };
const secModelos = (models, problems = []) => ({ id: 'modelos', titulo: 'm', repo: 'perfil', archivo: 'team-repos.json', estado: 'cargado', soloLectura: false, motivo: null,
  borrador: models === undefined ? {} : { models: clon2(models) }, problems, avisos: [], extras: { hoy: MOD_DEFAULTS, revisores: ['tycon-silent-failure-hunter', 'tycon-spec-first-checker', 'tycon-story-validator'] } });
const secSuites = (ms, problems = [], extras = { sinPipeline: SIN_PIPE }) => ({ id: 'suites', titulo: 's', repo: 'perfil', archivo: 'team-repos.json', estado: 'cargado', soloLectura: false, motivo: null,
  borrador: { merge_suites: clon2(ms) }, problems, avisos: [], extras });
const secInteg = (i, problems = []) => ({ id: 'integraciones', titulo: 'i', repo: 'perfil', archivo: 'team-profile.json', estado: 'cargado', soloLectura: false, motivo: null,
  borrador: { integrations: clon2(i) }, problems, avisos: [] });
/** Una de las tres secciones sobre la pantalla falsa: sus tablas, sus renglones y lo que viaja al revisar. */
async function compacta(seccion) {
  const p = await pantallaFalsa([seccion], { '/api/config/revisar': () => ({ ok: true, texto: '', diferencias: [] }) });
  assert.strictEqual(p.error, null);
  const clases = (x) => String(x.attrs.class || '').split(' ');
  const de = (n, clase) => p.todo(n).filter((x) => clases(x).includes(clase));
  const tablas = () => de(p.sec(seccion.id), 'tabla2');
  const renglones = (tabla) => tabla.hijos.filter((x) => clases(x).includes('r'));
  const texto = (n) => p.todo(n).map((x) => x.textContent).join(' | ');
  const revisado = async () => { await p.click('Revisar cambios', seccion.id); return p.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop().cuerpo.borrador; };
  const esperar = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  return { ...p, clases, de, tablas, renglones, texto, revisado, esperar };
}

test('T1 Modelos_TresTablasUnRenglonPorTrabajo @story-2.59 @ac-1', async () => {
  const p = await compacta(secModelos(MODELOS_2));
  // las tablas de los trabajos (las de cada proveedor y la de la noche van aparte: T35 y T38)
  const t = p.tablas().filter((x) => !p.clases(x).includes('proveedores') && !p.clases(x).includes('noche'));
  assert.strictEqual(t.length, 5, 'el nivel general, los revisores (un solo grupo), el pase, los ayudantes y los revisores en Codex');
  assert.ok(t.every((x) => p.clases(x).includes('modelos')));
  const [rev, cada, adv, ayu, cdx] = t.map((x) => p.renglones(x));
  assert.deepStrictEqual([rev.length, cada.length, adv.length, ayu.length, cdx.length], [2, 3, 3, 4, 1], 'las 2 vueltas · los 3 revisores instalados · pase: normal, pesada y la historia antes de programar · ayudantes + 3 sesiones · Codex: un renglón');
  for (const fila of [...rev, ...cada, ...adv, ...ayu, ...cdx]) {
    assert.strictEqual(p.de(fila, 'hoy').length, 1, `${p.texto(fila)}: su valor por defecto`);
    assert.strictEqual(p.todo(fila).filter((n) => n.tag === 'select').length, 1, `${p.texto(fila)}: un selector`);
  }
  // la columna «Por defecto» en niveles
  assert.match(p.texto(rev[0]), /Primera vuelta \| la primera revisión del trabajo terminado \| equilibrado/);
  assert.match(p.texto(adv[1]), /pesada \| una historia grande o delicada \| potente/);
  assert.match(p.texto(ayu[3]), /pesada \| potente/, 'la sesión pesada: opus (potente) por defecto (7.35)');
  // cada revisor instalado: lo cambiado por la organización primero y resaltado, con lo que usa hoy y de dónde sale
  assert.deepStrictEqual(cada.map((f) => p.clases(f).includes('cambiado')), [true, true, false]);
  assert.match(p.texto(cada[0]), /Fallas que pasan en silencio \| tycon-silent-failure-hunter \| potente \| cambiado por tu organización/);
  assert.match(p.texto(cada[2]), /Que la historia esté completa antes de empezar \| tycon-story-validator \| equilibrado \| igual que la primera vuelta/);
  const sinValor = p.todo(cada[2]).find((n) => n.tag === 'select');
  assert.deepStrictEqual([sinValor.value, sinValor.hijos[0].textContent], ['', 'como la primera vuelta (equilibrado)'], 'sin valor propio: «como la primera vuelta»');
  // la lista, abierta porque la organización cambió dos; sin cambios, plegada
  const lista = p.todo(p.sec('modelos')).find((n) => n.tag === 'details' && /lista-revisores/.test(n.attrs.class || ''));
  assert.strictEqual(lista.attrs.open, 'open', 'con cambios, abierta');
  const sinCambios = await compacta(secModelos({}));
  assert.strictEqual(sinCambios.todo(sinCambios.sec('modelos')).find((n) => n.tag === 'details' && /lista-revisores/.test(n.attrs.class || '')).attrs.open, undefined, 'sin cambios, plegada');
  assert.ok(!p.todo(p.sec('modelos')).some((n) => n.tag === 'select' && n.attrs['aria-label'] === 'Revisor'), 'sin selector para agregar: están todos');
  // un revisor que trae su propio nivel lo dice así, no «como la primera vuelta»
  const propio = p.todo(cada[1]).find((n) => n.tag === 'select');
  assert.match(propio.hijos[0].textContent, /^el suyo, sin cambiar \(/, 'spec-first trae el suyo');
  // elegir el mismo nivel que ya toma no cambia nada, y el renglón lo dice
  sinValor.on.change({ target: { value: 'balanced' } });
  assert.match(p.texto(cada[2]), /no cambia nada: es lo que ya toma; podés quitarlo/);
  sinValor.on.change({ target: { value: 'strong' } });
  assert.doesNotMatch(p.texto(cada[2]), /no cambia nada/);
  // el tope, un renglón al pie, fuera de las tablas
  const tope = p.de(p.sec('modelos'), 'tope');
  assert.strictEqual(tope.length, 1);
  assert.ok(p.todo(tope[0]).some((n) => n.tag === 'input' && n.attrs.type === 'checkbox'));
  assert.ok(p.todo(tope[0]).some((n) => n.tag === 'select' && n.value === 'strong'));
});

test('T2 Modelos_TextosDelDueno @story-2.59 @ac-2', async () => {
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.deepStrictEqual([t('es', 'pantalla.porDefecto2'), t('es', 'pantalla.tuOrganizacionUsa'), t('es', 'pantalla.elPorDefecto')], ['Por defecto', 'Tu organización usa', 'el por defecto']);
  assert.deepStrictEqual([t('en', 'pantalla.porDefecto2'), t('en', 'pantalla.tuOrganizacionUsa'), t('en', 'pantalla.elPorDefecto')], ['Default', 'Your organization uses', 'the default']);
  const p = await compacta(secModelos(MODELOS_2));
  const cab = p.de(p.tablas()[0], 'h')[0];
  assert.deepStrictEqual(p.todo(cab).filter((n) => n.tag === 'span').map((n) => n.textContent).slice(0, 3), ['Trabajo', 'Por defecto', 'Tu organización usa']);
  const primera = p.todo(p.renglones(p.tablas()[0])[0]).find((n) => n.tag === 'select');
  assert.deepStrictEqual([primera.hijos[0].attrs.value, primera.hijos[0].textContent], ['', 'el por defecto']);
  assert.match(p.textoDe('modelos'), /«el por defecto»/, 'la ayuda de arriba dice qué hace «el por defecto»');
  // «historia», nunca «story», en castellano (los identificadores de los revisores, entre paréntesis, no son texto)
  const s = await compacta(secSuites(SUITES_5)); const i = await compacta(secInteg(INTEG));
  for (const [id, x] of [['modelos', p], ['suites', s], ['integraciones', i]]) assert.doesNotMatch(x.textoDe(id).replace(/\(?\btycon-[a-z0-9-]+\)?/g, ''), /\bstor(y|ies)\b/i, id);
  assert.match(p.textoDe('modelos'), /Sesión, historia pesada/);
});

test('T3 Modelos_CambiarYVolverAlPorDefecto @story-2.59 @ac-3', async () => {
  const sel = (p, tabla, fila) => p.todo(p.renglones(p.tablas()[tabla])[fila]).find((n) => n.tag === 'select');
  let p = await compacta(secModelos(MODELOS_2));
  sel(p, 3, 0).on.change({ target: { value: 'balanced' } });   // los ayudantes
  assert.deepStrictEqual((await p.revisado()).models, { ...enNiveles(MODELOS_2), helpers: 'balanced' });
  p = await compacta(secModelos(MODELOS_2));
  sel(p, 2, 1).on.change({ target: { value: '' } });        // la historia pesada vuelve al por defecto: adversarial queda vacío y sale
  const sinPesada = enNiveles(MODELOS_2); delete sinPesada.adversarial;
  assert.deepStrictEqual((await p.revisado()).models, sinPesada);
  p = await compacta(secModelos(MODELOS_2));
  sel(p, 1, 0).on.change({ target: { value: '' } });        // un revisor vuelve a «igual que su vuelta»: sale su valor propio
  const sinUno = enNiveles(MODELOS_2); delete sinUno.reviewer[Object.keys(MODELOS_2.reviewer)[0]];
  assert.deepStrictEqual((await p.revisado()).models, sinUno, 'sacar un revisor particular');
});

test('T4 Modelos_PorEncimaDelTope @story-2.59 @ac-4', async () => {
  const TEAM = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
  const rev = (models) => ORG.revisar({ seccion: 'modelos', texto: ORG.formatJson(TR_BASE), borrador: { models }, lectores: { 'team-repos.js': TEAM } });
  const malo = rev(MODELOS_2);
  assert.strictEqual(malo.ok, false, 'no se puede proponer');
  assert.strictEqual(malo.texto, null);
  assert.deepStrictEqual(malo.problems.map((x) => x.path), ['models.adversarial.heavy']);
  assert.strictEqual(rev({ ...MODELOS_2, adversarial: { heavy: 'opus' } }).ok, true, 'igual al tope: se propone');
  assert.strictEqual(rev({ mandatory_ceiling: true, ceiling: 'sonnet' }).ok, true, 'el por defecto (opus) por encima del tope no se marca');
  const { mandatory_ceiling: _m, ceiling: _c, ...sinTope } = MODELOS_2;
  assert.strictEqual(rev(sinTope).ok, true, 'sin tope, nada');
  // la pantalla: el renglón en rojo con su mensaje; los demás, no
  const p = await compacta(secModelos(MODELOS_2, [{ path: 'models.adversarial.heavy', message: 'pasa el tope obligatorio (opus)' }]));
  const filas = p.tablas().flatMap((x) => p.renglones(x));
  const malas = filas.filter((f) => p.clases(f).includes('mal'));
  assert.strictEqual(malas.length, 1);
  assert.match(p.texto(malas[0]), /pesada/);
  assert.match(p.texto(malas[0]), /pasa el tope obligatorio \(opus\): elegí uno igual o menor/);
  assert.ok(p.clases(p.todo(malas[0]).find((n) => n.tag === 'select')).includes('bad'));
  // al cargar, el sitio ya lo marca (la vista trae el problema) y «revisar» no deja proponer
  await conPerfil({ repos: { ...TR_BASE, models: MODELOS_2 } }, async ({ seccion, revisar }) => {
    const v = await seccion('modelos');
    assert.deepStrictEqual(v.problems.map((x) => x.path), ['models.adversarial.heavy'], JSON.stringify(v.problems));
    const r = await revisar('modelos', { models: MODELOS_2 });
    assert.strictEqual(r.ok, false);
  });
});

test('T5 Repos_UnRenglonPorRepo @story-2.59 @ac-5', async () => {
  const p = await compacta(secSuites(SUITES_5));
  const t = p.tablas();
  assert.strictEqual(t.length, 1);
  const filas = p.renglones(t[0]);
  assert.strictEqual(filas.length, 5, 'un renglón por repo');
  const textos = ['acme / Cobranzas / CobranzasBackend', 'acme / Cobranzas / CobranzasFormularios', 'acme / portal-clientes',
    'acme / Plataforma / herramientas-internas-del-equipo-de-plataforma-con-un-nombre-muy-largo', 'acme / sitio-publico'];
  filas.forEach((f, i) => {
    const ic = p.de(f, 'ic')[0];
    assert.strictEqual(ic.attrs['aria-label'], SUITES_5.repos[i].repo.platform === 'github' ? 'GitHub' : 'Azure DevOps');
    const rt = p.de(f, 'repo-t')[0];
    assert.deepStrictEqual([rt.textContent, rt.attrs.title], [textos[i], textos[i]], 'el repo entero, y entero en su título');
    assert.strictEqual(p.todo(p.de(f, 'regla')[0]).filter((n) => n.tag === 'select').length, 1);
    const pc = p.de(f, 'pc')[0];
    // la celda es un texto, o el pipeline y su nota (el pipeline que la regla no usa): el título los trae enteros
    const partes = p.todo(pc).filter((n) => n !== pc && n.textContent).map((n) => n.textContent);
    assert.strictEqual(pc.attrs.title, partes.length ? partes.join(' · ') : pc.textContent, 'las pruebas completas, enteras en su título');
    assert.deepStrictEqual(p.todo(p.de(f, 'acc')[0]).filter((n) => n.tag === 'button').map((n) => n.textContent), ['✎', '✕']);
    assert.strictEqual(p.todo(f).filter((n) => n.tag === 'input').length, 0, 'cerrado: sin campos de texto');
  });
  assert.strictEqual(p.de(filas[0], 'pc')[0].textContent, 'Cobranzas/pruebas-completas');
  assert.match(p.textoDe('suites'), /Cada repo usa la regla de la organización, salvo que elijas otra para él\./);
  const { t: tx } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.strictEqual(tx('en', 'pantalla.cadaRepoUsaLaRegla'), "Each repo uses the organization's rule, unless you pick another one for it.");
});

test('T6 Repos_EditarAgregarSacar @story-2.59 @ac-6', async () => {
  let p = await compacta(secSuites(SUITES_5));
  const fila = (i) => p.renglones(p.tablas()[0])[i];
  const boton = (f, txt) => p.todo(f).find((n) => n.tag === 'button' && n.textContent === txt);
  boton(fila(1), '✎').on.click({}); await p.esperar();
  assert.strictEqual(boton(fila(1), '✎').attrs['aria-expanded'], 'true');
  const edit = p.de(fila(1), 'edit')[0];
  assert.ok(edit, '✎ abre los campos debajo del renglón');
  const repo = p.todo(edit).find((n) => n.tag === 'input' && n.attrs['data-path'] === 'merge_suites.repos.1.repo.repo');
  repo.on.input({ target: { value: 'CobranzasFront' } });
  p.todo(p.de(fila(1), 'regla')[0]).find((n) => n.tag === 'select').on.change({ target: { value: 'confiar-en-el-servidor' } }); await p.esperar();
  let esperado = clon2(SUITES_5); esperado.repos[1].repo.repo = 'CobranzasFront'; esperado.repos[1].rule = 'confiar-en-el-servidor';
  assert.deepStrictEqual((await p.revisado()).merge_suites, esperado, 'editar: sólo ese repo');
  boton(fila(1), 'Listo').on.click({}); await p.esperar();
  assert.strictEqual(p.de(fila(1), 'edit').length, 0, '«Listo» lo cierra');
  // ✕ saca sólo ese repo
  p = await compacta(secSuites(SUITES_5));
  boton(fila(2), '✕').on.click({}); await p.esperar();
  esperado = clon2(SUITES_5); esperado.repos.splice(2, 1);
  assert.deepStrictEqual((await p.revisado()).merge_suites, esperado);
  // + agrega la entrada de hoy, abierta
  p = await compacta(secSuites(SUITES_5));
  await p.click('+ Agregar repo', 'suites');
  assert.strictEqual(p.renglones(p.tablas()[0]).length, 6);
  assert.strictEqual(p.de(fila(5), 'edit').length, 1, 'el nuevo, abierto');
  // un repo nuevo nace sin plataforma: la pantalla no adivina; el lector frena hasta que se elija
  esperado = clon2(SUITES_5); esperado.repos.push({ repo: { platform: '', org: '', project: '', repo: '' }, rule: 'automatico' });
  assert.deepStrictEqual((await p.revisado()).merge_suites, esperado);
  // un repo con problema se dibuja abierto y con su mensaje
  p = await compacta(secSuites(SUITES_5, [{ path: 'merge_suites.repos.3.repo.org', message: 'falta' }, { path: 'merge_suites.repos.0.extra', message: 'clave desconocida' }]));
  assert.strictEqual(p.de(fila(3), 'edit').length, 1, 'abierto por su problema');
  assert.strictEqual(p.de(fila(0), 'edit').length, 1, 'también uno con una clave que no tiene campo');
  assert.match(p.texto(fila(0)), /no conoce|clave desconocida/i);
  assert.strictEqual(p.de(fila(2), 'edit').length, 0, 'los demás, cerrados');
});

test('T13 Repos_SinPipelineQuePasa @story-2.59 @ac-13', async () => {
  const pc = (p, i) => p.de(p.renglones(p.tablas()[0])[i], 'pc')[0].textContent;
  const MAQ = 'corren en la computadora del programador';
  const SRV = 'el servidor, si la rama exige un control; si no, la computadora del programador';
  // regla propia: automático y confiar, sin pipeline (los repos 3 y 4); con pipeline se ve el pipeline
  let p = await compacta(secSuites(SUITES_5));
  assert.deepStrictEqual([pc(p, 3), pc(p, 4), pc(p, 0)], [MAQ, SRV, 'Cobranzas/pruebas-completas']);
  // siempre en la máquina propio; y la de la organización cuando el repo no elige otra
  p = await compacta(secSuites({ default: 'confiar-en-el-servidor', repos: [{ repo: GH('a'), rule: 'siempre-en-la-maquina' }, { repo: GH('b'), full_tests_pipeline: 'ci' }, { repo: GH('c') }] }));
  assert.deepStrictEqual([pc(p, 0), pc(p, 1), pc(p, 2)], [MAQ, 'ci', SRV]);
  // cambiar la regla de la organización cambia el texto; sin declarar, automático
  const orgSel = p.todo(p.sec('suites')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'merge_suites.default');
  orgSel.on.change({ target: { value: 'siempre-en-la-maquina' } }); await p.esperar();
  assert.strictEqual(pc(p, 2), MAQ, 'la de la organización cambió');
  orgSel.on.change({ target: { value: '' } }); await p.esperar();
  assert.strictEqual(pc(p, 2), MAQ, 'sin declarar: automático');
  // y cambiar la regla del repo también
  p.todo(p.de(p.renglones(p.tablas()[0])[2], 'regla')[0]).find((n) => n.tag === 'select').on.change({ target: { value: 'confiar-en-el-servidor' } }); await p.esperar();
  assert.strictEqual(pc(p, 2), SRV);
  // un sitio que no manda qué pasa no lo inventa
  const w = await compacta(secSuites({ repos: [{ repo: GH('c'), rule: 'automatico' }] }, [], null));
  assert.strictEqual(pc(w, 0), 'sin pipeline');
  // el servidor manda el mapa con el lector del árbol
  await conPerfil({ repos: { ...TR_BASE, merge_suites: SUITES_5 } }, async ({ seccion }) => {
    assert.deepStrictEqual((await seccion('suites')).extras.sinPipeline, SIN_PIPE);
  });
});

test('T7 Integraciones_UnRenglonPorIntegracion @story-2.59 @ac-7', async () => {
  let p = await compacta(secInteg(INTEG));
  const filas = p.renglones(p.tablas()[0]);
  assert.strictEqual(filas.length, 10, 'la de horas, las tres de la plataforma del equipo (8.85), la de los avisos (story 7.40), las cuatro de antes y CodeGraph');
  assert.ok(p.clases(p.tablas()[0]).includes('integ'));
  filas.forEach((f) => { assert.strictEqual(p.de(f, 'que').length, 1); assert.strictEqual(p.todo(f).filter((n) => n.tag === 'select').length, 1); });
  assert.match(p.texto(filas[0]), /Registro de horas/, 'el primero es la herramienta de horas');
  assert.match(p.texto(filas[1]), /Avisos/, 'el segundo, los canales de aviso');
  assert.deepStrictEqual(p.todo(filas[4]).find((n) => n.tag === 'select').hijos.map((o) => o.attrs.value), ['', 'true', 'false', 'detect'], 'codex suma «si está instalado»');
  p.todo(filas[3]).find((n) => n.tag === 'select').on.change({ target: { value: 'true' } });
  assert.deepStrictEqual((await p.revisado()).integrations, { ...INTEG, mailbox: true });
  p = await compacta(secInteg(INTEG));
  p.todo(p.renglones(p.tablas()[0])[0]).find((n) => n.tag === 'select').on.change({ target: { value: '' } });
  const { clockify: _c, ...sinClockify } = INTEG;
  assert.deepStrictEqual((await p.revisado()).integrations, sinClockify, '«sin declarar» saca la hoja');
});

test('T8 Compacta_SinTocarNadaNoCambia @story-2.59 @ac-8', async () => {
  // el servidor carga los modelos en niveles; lo que llega así viaja igual
  for (const [s, k, v] of [[secModelos(enNiveles(MODELOS_2)), 'models', enNiveles(MODELOS_2)], [secSuites(SUITES_5), 'merge_suites', SUITES_5], [secInteg(INTEG), 'integrations', INTEG]]) {
    const p = await compacta(s);
    const va = (await p.revisado())[k];
    assert.strictEqual(JSON.stringify(va), JSON.stringify(v), `${s.id}: mismo orden y mismas claves`);
  }
});

test('T9 Compacta_HojaConTemaYTelefono @story-2.59 @ac-9 @ac-10', () => {
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  const reglas = css.match(/[^{}]*\.(tabla2|tope|repo-t|ic|pc|integ)\b[^{}]*\{[^{}]*\}/g) || [];
  assert.ok(reglas.length >= 8, `las reglas de las tablas (${reglas.length})`);
  for (const r of reglas) assert.doesNotMatch(r.slice(r.indexOf('{')), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, `sin colores fijos: ${r.trim().slice(0, 80)}`);
  // las columnas de Modelos: el trabajo con un ancho acotado y el resto para el selector y su equivalencia; el selector,
  // del mismo ancho en todos los renglones de las tres tablas, y la equivalencia en un renglón
  assert.match(css, /\.tabla2\.modelos\{[^}]*grid-template-columns:minmax\(\d+em,\d+em\) max-content minmax\(0,1fr\)/);
  assert.match(css, /\.tabla2\.modelos select\.corto\{[^}]*width:\d+em/);
  assert.match(css, /\.tabla2\.modelos \.equiv\{[^}]*white-space:nowrap/);
  // nada cortado en Repos: sin puntos suspensivos
  for (const r of reglas.filter((x) => /\.(repo-t|pc)\b/.test(x))) assert.doesNotMatch(r, /text-overflow:ellipsis/, r.trim().slice(0, 80));
  const tel = /@media \(max-width:640px\)\{([\s\S]*?)\n\}/.exec(css);
  assert.ok(tel && /\.tabla2/.test(tel[1]), 'el teléfono baja los renglones a dos líneas');
});

test('T10 Compacta_TextosEnLosDosIdiomas @story-2.59 @ac-10', () => {
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const claves = ['pantalla.porDefecto2', 'pantalla.tuOrganizacionUsa', 'pantalla.elPorDefecto', 'pantalla.llegaATodasLasMaquinas3', 'pantalla.cadaRepoUsaLaRegla',
    'pantalla.correnEnLaMaquinaDelDev', 'pantalla.elServidorSiLaRama', 'pantalla.sinPipeline', 'pantalla.pasaElTopeObligatorio', 'pantalla.editarElRepo',
    'pantalla.quitarElRepo', 'pantalla.listo', 'pantalla.pruebasCompletas', 'pantalla.usaHoy'];
  for (const k of claves) {
    assert.notStrictEqual(t('es', k), k, `${k} en castellano`);
    assert.notStrictEqual(t('en', k), k, `${k} en inglés`);
    assert.notStrictEqual(t('en', k), t('es', k), `${k} distinto en cada idioma`);
    assert.ok(ORG.pantalla().includes(`'${k}'`), `${k} lo usa la pantalla`);
  }
});

// ── el pipeline que la regla no usa, atenuado ────────────────────────────────────────────────────────────────────────
test('T1 Repos_PipelineQueLaReglaNoUsa_Atenuado @story-2.59.1 @ac-1 @ac-2 @ac-3', async () => {
  const ms = { default: 'siempre-en-la-maquina', repos: [
    { repo: GH('propia'), rule: 'siempre-en-la-maquina', full_tests_pipeline: 'ci-a' },
    { repo: GH('de-la-org'), full_tests_pipeline: 'ci-b' },
    { repo: GH('auto'), rule: 'automatico', full_tests_pipeline: 'ci-c' },
    { repo: GH('confiar'), rule: 'confiar-en-el-servidor', full_tests_pipeline: 'ci-d' },
  ] };
  const p = await compacta(secSuites(ms));
  const celda = (i) => p.de(p.renglones(p.tablas()[0])[i], 'pc')[0];
  const atenuado = (i) => p.de(celda(i), 'ignorado').length === 1 && p.texto(celda(i)).includes('no se usa con esta regla');
  assert.deepStrictEqual([0, 1, 2, 3].map(atenuado), [true, true, false, false], 'sólo con «siempre en la máquina», propia o de la organización');
  assert.ok(p.texto(celda(0)).includes('ci-a') && p.texto(celda(1)).includes('ci-b'), 'el nombre sigue entero');
  assert.match(celda(0).attrs.title, /ci-a.*no se usa con esta regla/, 'el título lo dice');
  // la regla de la organización a automático: el segundo deja de estar atenuado; el primero tiene la suya
  p.todo(p.sec('suites')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'merge_suites.default').on.change({ target: { value: 'automatico' } });
  await p.esperar();
  assert.deepStrictEqual([0, 1].map(atenuado), [true, false]);
  // sin tocar, lo mismo que llegó
  const q = await compacta(secSuites(ms));
  assert.strictEqual(JSON.stringify((await q.revisado()).merge_suites), JSON.stringify(ms));
});

test('T2 Repos_PipelineNoUsado_TextosEnLosDosIdiomas @story-2.59.1 @ac-4', () => {
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.deepStrictEqual([t('es', 'pantalla.noSeUsaConEstaRegla'), t('en', 'pantalla.noSeUsaConEstaRegla')], ['no se usa con esta regla', 'not used with this rule']);
  assert.ok(ORG.pantalla().includes("'pantalla.noSeUsaConEstaRegla'"));
});

test('T3 Repos_PipelineNoUsado_HojaConTema @story-2.59.1 @ac-4', () => {
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  const reglas = css.match(/[^{}]*\.(ignorado|nota)\b[^{}]*\{[^{}]*\}/g) || [];
  assert.ok(reglas.length >= 2, `las reglas del pipeline atenuado (${reglas.length})`);
  for (const r of reglas) assert.doesNotMatch(r.slice(r.indexOf('{')), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, r.trim().slice(0, 80));
});

// ── qué hace cada regla, debajo de su selector ──────────────────────────────────────────────────────────────────────
const QUE_HACE = { automatico: 'server-if-required', 'siempre-en-la-maquina': 'machine-always', 'confiar-en-el-servidor': 'server-only' };
const LINEA = {
  automatico: 'el servidor, si la rama le exige las pruebas; si no, la computadora del programador',
  siempre: 'en la computadora del programador, aunque el servidor también las corra',
  confiar: 'sólo el servidor; sirve si de verdad las corre',
};
// un repo sin regla propia: qué hace la regla de la organización
const COMO_ORG = (queHace) => `como la organización: ${queHace}`;

test('T1 Repos_QueHaceCadaRegla_DebajoDelSelector @story-2.59.2 @ac-1 @ac-3', async () => {
  const ms = { default: 'automatico', repos: [
    { repo: GH('sin-regla') },
    { repo: GH('auto'), rule: 'automatico' },
    { repo: GH('siempre'), rule: 'siempre-en-la-maquina', full_tests_pipeline: 'ci-s' },
    { repo: GH('confiar'), rule: 'confiar-en-el-servidor' },
  ] };
  const extras = { sinPipeline: SIN_PIPE, queHace: QUE_HACE };
  const p = await compacta(secSuites(ms, [], extras));
  const linea = (nodo) => { const q = p.de(nodo, 'que-hace'); return q.length === 1 ? p.texto(q[0]) : null; };
  const deRepo = (i) => linea(p.de(p.renglones(p.tablas()[0])[i], 'regla')[0]);
  const orgSel = () => p.todo(p.sec('suites')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'merge_suites.default');
  const deOrg = () => { const sel = orgSel(); const caja = p.todo(p.sec('suites')).find((n) => n.tag === 'div' && n.attrs.class === 'campo' && p.todo(n).includes(sel)); return linea(caja); };
  assert.deepStrictEqual([0, 1, 2, 3].map(deRepo), [COMO_ORG(LINEA.automatico), LINEA.automatico, LINEA.siempre, LINEA.confiar]);
  assert.strictEqual(deOrg(), LINEA.automatico);
  // al cambiar la opción, cambia la línea (la del repo y la de la organización)
  p.todo(p.de(p.renglones(p.tablas()[0])[1], 'regla')[0]).find((n) => n.tag === 'select').on.change({ target: { value: 'confiar-en-el-servidor' } });
  await p.esperar();
  assert.strictEqual(deRepo(1), LINEA.confiar);
  orgSel().on.change({ target: { value: 'siempre-en-la-maquina' } });
  await p.esperar();
  assert.strictEqual(deOrg(), LINEA.siempre);
  assert.strictEqual(deRepo(0), COMO_ORG(LINEA.siempre), 'el repo sin regla propia dice qué hace la de la organización');
  // «sin declarar» en la organización: rige automático
  orgSel().on.change({ target: { value: '' } });
  await p.esperar();
  assert.strictEqual(deOrg(), LINEA.automatico);
  // sin tocar, lo mismo que llegó; la nota «sin pipeline» y el pipeline que la regla no usa, igual
  const q = await compacta(secSuites(ms, [], extras));
  assert.strictEqual(JSON.stringify((await q.revisado()).merge_suites), JSON.stringify(ms));
  const pc = (i) => p.texto(q.de(q.renglones(q.tablas()[0])[i], 'pc')[0]);
  assert.strictEqual(pc(0), 'corren en la computadora del programador');
  assert.match(pc(2), /ci-s.*no se usa con esta regla/);
});

test('T2 Repos_QueHace_SaleDelLector @story-2.59.2 @ac-2', async () => {
  assert.deepStrictEqual(ORG.queHacePorRegla(TR), Object.fromEntries(TR.MERGE_RULES.map((r) => [r, TR.suitesWithRule(r)])));
  assert.deepStrictEqual(ORG.queHacePorRegla(TR), QUE_HACE);
  assert.strictEqual(TR.suitesWithRule('otra'), null);
  assert.strictEqual(ORG.queHacePorRegla({ MERGE_RULES: TR.MERGE_RULES, suitesWithoutPipeline: TR.suitesWithoutPipeline }), null, 'un lector anterior');
  // sin la respuesta del lector, ninguna línea
  const p = await compacta(secSuites({ default: 'automatico', repos: [{ repo: GH('c'), rule: 'automatico' }] }));
  assert.strictEqual(p.todo(p.sec('suites')).filter((n) => n.attrs && n.attrs.class === 'que-hace').length, 0);
  // una respuesta incompleta o con un valor que la pantalla no conoce: esa regla queda sin línea, las demás la tienen
  const raro = { automatico: 'otra-cosa', 'siempre-en-la-maquina': 'machine-always' };
  const r = await compacta(secSuites({ default: 'automatico', repos: [
    { repo: GH('a'), rule: 'automatico' }, { repo: GH('s'), rule: 'siempre-en-la-maquina' }, { repo: GH('c'), rule: 'confiar-en-el-servidor' }, { repo: GH('o'), full_tests_pipeline: 'ci' },
  ] }, [], { sinPipeline: SIN_PIPE, queHace: raro }));
  const lineaDe = (i) => { const q = r.de(r.de(r.renglones(r.tablas()[0])[i], 'regla')[0], 'que-hace'); return q.length ? r.texto(q[0]) : null; };
  // el repo que sigue a la organización (automático, con un valor que la pantalla no conoce) tampoco tiene línea
  assert.deepStrictEqual([0, 1, 2, 3].map(lineaDe), [null, LINEA.siempre, null, null]);
  // el servidor manda la respuesta con el lector del árbol
  await conPerfil({ repos: { ...TR_BASE, merge_suites: SUITES_5 } }, async ({ seccion }) => {
    assert.deepStrictEqual((await seccion('suites')).extras.queHace, QUE_HACE);
  });
});

test('T3 Repos_QueHace_TextosEnLosDosIdiomas @story-2.59.2 @ac-4', () => {
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const claves = { 'pantalla.comoLaOrganizacion': ['como la organización: {queHace}', "like the organization: {queHace}"],
    'pantalla.queHaceAutomatico': [LINEA.automatico, "the server, if the branch requires the tests; otherwise the dev's machine"],
    'pantalla.queHaceSiempre': [LINEA.siempre, "on the dev's machine, even if the server also runs them"],
    'pantalla.queHaceConfiar': [LINEA.confiar, 'only the server; useful if it really runs them'] };
  for (const [k, [es, en]] of Object.entries(claves)) {
    assert.deepStrictEqual([t('es', k), t('en', k)], [es, en], k);
    assert.ok(ORG.pantalla().includes(`'${k}'`), `${k} lo usa la pantalla`);
  }
});

test('T33 Repos_ComoLaOrganizacionDiceQueHace @story-2.61.3 @ac-7 — el repo que sigue a la organización dice qué hace su regla, y cambia con ella', async () => {
  const ms = { repos: [{ repo: GH('sigue') }, { repo: GH('propia'), rule: 'confiar-en-el-servidor' }] };
  const p = await compacta(secSuites(ms, [], { sinPipeline: SIN_PIPE, queHace: QUE_HACE }));
  const deRepo = (i) => { const q = p.de(p.de(p.renglones(p.tablas()[0])[i], 'regla')[0], 'que-hace'); return q.length === 1 ? p.texto(q[0]) : null; };
  const orgSel = () => p.todo(p.sec('suites')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'merge_suites.default');
  // sin declarar en la organización: rige automático, y el repo lo dice
  assert.strictEqual(deRepo(0), COMO_ORG(LINEA.automatico));
  assert.strictEqual(deRepo(1), LINEA.confiar, 'el de regla propia, sin cambios');
  for (const [regla, linea] of [['siempre-en-la-maquina', LINEA.siempre], ['confiar-en-el-servidor', LINEA.confiar], ['automatico', LINEA.automatico]]) {
    orgSel().on.change({ target: { value: regla } });
    await p.esperar();
    assert.strictEqual(deRepo(0), COMO_ORG(linea), `con «${regla}» arriba`);
  }
  assert.ok(!p.todo(p.sec('suites')).some((n) => n.attrs && n.attrs.class === 'que-hace' && /regla de arriba/.test(p.texto(n))), 'ningún «sigue la regla de arriba»');
});

test('T4 Repos_QueHace_HojaConTema @story-2.59.2 @ac-4', () => {
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  const reglas = css.match(/[^{}]*\.que-hace\b[^{}]*\{[^{}]*\}/g) || [];
  assert.ok(reglas.length >= 1, 'la regla de la línea');
  for (const r of reglas) assert.doesNotMatch(r.slice(r.indexOf('{')), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, r.trim().slice(0, 80));
});

// ── Quién puede reenviar el ok de un dev (approvals.relay_session) ─────────────────────────────────────
test('8.63 Seccion_ReenvioDelOk @story-8.63 @ac-12 — la sección valida con el lector de la máquina y va en «Quién puede qué»', () => {
  const s = ORG.seccionPorId('aprobaciones');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.rutas], ['team-profile.json', 'perfil', 'harness-config', ['approvals'], ['approvals.relay_session', 'approvals.delegated_signing', 'approvals.owner_only', 'approvals.delegated_machines', 'approvals.levels', 'approvals.local_commit']]);
  const rev = (borrador) => ORG.revisar({ seccion: 'aprobaciones', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const ok = rev({ approvals: { relay_session: 'coordinadora' } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, ORG.formatJson({ ...PERFIL_TYCON, approvals: { relay_session: 'coordinadora' } }));
  const malo = rev({ approvals: { relay_session: 42 } });
  assert.strictEqual(malo.ok, false);
  assert.ok(malo.problems.some((p) => p.path === 'approvals.relay_session'), JSON.stringify(malo.problems));
  // la pantalla la dibuja en «Quién puede qué», con sus textos en las dos lenguas
  for (const idioma of ['es', 'en']) {
    const js = ORG.pantalla(idioma);
    assert.match(js, /aprobaciones: editorAprobaciones/);
    assert.match(js, /'sitio', 'personas', 'responsables', 'aprobaciones'/);
    // sí o no: el «sí» escribe el rol que ya tenga o «coordinadora» (su nombre se cambia aparte; la prueba de abajo);
    // la sesión se designa en la máquina, así que la pantalla nunca pide el nombre de una sesión
    assert.match(js, /selector\(T\('pantalla\.quienReenviaElOk'\), rol \? 'si' : ''/);
    assert.match(js, /x === 'si' \? \(rol \|\| 'coordinadora'\) : ''/);
    assert.doesNotMatch(js, /campo\(T\('pantalla\.quienReenviaElOk'\)/, 'no pide el nombre de una sesión');
  }
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.match(textos.t('es', 'pantalla.quienReenviaElOkAyuda'), /escribe en el chat de esa sesión/);
  for (const k of ['pantalla.quienReenviaElOk', 'pantalla.quienReenviaElOkNo', 'pantalla.quienReenviaElOkSi', 'pantalla.quienReenviaElOkAyuda', 'org.capaSinApprovals']) {
    assert.ok(textos.t('es', k, { req: 'x', version: 'y' }) !== textos.t('en', k, { req: 'x', version: 'y' }), `${k} en las dos lenguas`);
  }
});

test('Seccion_ReenvioDelOk_ElNombreDelRol — con «Sí», el nombre del rol se cambia y la frase de la ayuda lo usa', async () => {
  // 🔴 rojo: no hay dónde poner el nombre, la ayuda dice siempre «coordinadora», o se lee «Cuál sesión es se designa».
  const abrir = async (borrador, idioma = 'es') => {
    const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('aprobaciones', { repo: 'perfil', borrador })], idioma, hash: '#seccion-aprobaciones' });
    const todos = () => { const out = []; (function walk(x) { out.push(x); (x.hijos || []).forEach(walk); })(r.creados.filter((n) => n.attrs.id === 'seccion-aprobaciones').pop()); return out; };
    const esperar = async () => { for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x)); };
    return { r, todos, esperar, texto: () => todos().map((n) => n.textContent || '').join(' | ') };
  };
  // con «No» no se pide el nombre, y la ayuda sale sin la errata
  const no = await abrir({});
  // (los campos de la lista de máquinas, de la 8.116, están siempre: el que no hay es el del nombre del rol)
  assert.ok(!no.todos().some((n) => n.tag === 'input' && n.attrs['data-path'] === 'approvals.relay_session.nombre'), 'sin «Sí», no hay campo');
  assert.match(no.texto(), /el programador escribe en el chat de esa sesión «Esta sesión es la coordinadora»/);
  assert.doesNotMatch(no.texto(), /Cuál sesión es se designa/);
  // elegir «Sí» trae el campo con «coordinadora», el nombre de fábrica
  no.todos().find((n) => n.tag === 'select' && n.attrs['data-path'] === 'approvals.relay_session').on.change({ target: { value: 'si' } }); await no.esperar();
  const deFabrica = no.todos().find((n) => n.tag === 'input' && n.attrs['aria-label'] === '¿Cómo la llaman?');
  assert.ok(deFabrica, 'con «Sí», aparece el campo');
  assert.strictEqual(deFabrica.attrs.value, 'coordinadora');
  // con un nombre propio: el campo lo trae, la ayuda lo nombra y avisa que cambiarlo pide designar de nuevo
  const si = await abrir({ approvals: { relay_session: 'líder' } });
  const campoNombre = si.todos().find((n) => n.tag === 'input' && n.attrs['aria-label'] === '¿Cómo la llaman?');
  assert.ok(campoNombre, 'con «Sí», el campo del nombre');
  assert.strictEqual(campoNombre.attrs.value, 'líder');
  assert.match(si.texto(), /«Esta sesión es la líder»/);
  assert.match(si.texto(), /Si cambiás el nombre, hay que volver a escribirlo con el nombre nuevo/);
  // escribir otro nombre lo guarda y la ayuda cambia en el lugar; vacío vuelve a «coordinadora»
  campoNombre.on.input({ target: { value: '  jefa  ' } }); await si.esperar();
  assert.match(si.texto(), /«Esta sesión es la jefa»/);
  campoNombre.on.input({ target: { value: '' } }); await si.esperar();
  assert.match(si.texto(), /«Esta sesión es la coordinadora»/);
  const en = await abrir({ approvals: { relay_session: 'lead' } }, 'en');
  assert.ok(en.todos().some((n) => n.tag === 'input' && n.attrs['aria-label'] === 'What do you call it?'));
  assert.match(en.texto(), /names the role \(lead\)/);
});

// 🔴 Falla con: la clave sin lugar en la sección, sin sus dos valores en la pantalla, o propuesta a una capa que pide una
// versión cuyo lector no la conoce (esa máquina leería la clave como rota y se quedaría sin firmas delegadas).
test('8.242-Sitio_ClaveCommitLocal (T24) @story-8.242 @ac-17', async () => {
  assert.ok(ORG.seccionPorId('aprobaciones').rutas.includes('approvals.local_commit'));
  const rev = (borrador) => ORG.revisar({ seccion: 'aprobaciones', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  for (const v of ['agent', 'coordinator']) assert.strictEqual(rev({ approvals: { local_commit: v } }).ok, true, v);
  const malo = rev({ approvals: { local_commit: 'si' } });
  assert.ok(malo.problems.some((p) => p.path === 'approvals.local_commit'), JSON.stringify(malo.problems));
  // la versión mínima: con la de antes no se propone y se dice por qué; con la que la trae, sí
  const doc = { ...PERFIL_TYCON, approvals: { local_commit: 'coordinator' } };
  assert.ok(ORG.clavesQuePidenVersion({ actual: PERFIL_TYCON, doc }).some(([k, v]) => k === 'approvals.local_commit' && v === ORG.LOCAL_COMMIT_SINCE));
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const bajo = ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.SIGNATURE_LIST_SINCE)), versionImagen: '2026.10.15.48', doc: { approvals: { local_commit: 'coordinator' } } });
  assert.strictEqual(bajo, textos.t('es', 'org.capaSinCommitLocal', { req: `>= ${ORG.SIGNATURE_LIST_SINCE}`, version: ORG.LOCAL_COMMIT_SINCE }));
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.LOCAL_COMMIT_SINCE)), versionImagen: '2026.10.15.48', doc: { approvals: { local_commit: 'coordinator' } } }), null);
  for (const k of ['pantalla.commitLocal', 'pantalla.commitLocalAgente', 'pantalla.commitLocalCoordinadora', 'pantalla.commitLocalAyuda', 'org.capaSinCommitLocal']) {
    assert.notStrictEqual(textos.t('es', k, { req: 'x', version: 'y' }), textos.t('en', k, { req: 'x', version: 'y' }), `${k} en las dos lenguas`);
  }
  // la pantalla: el selector con sus dos valores y qué hace cada uno; el agente es lo de fábrica
  const abrir = async (borrador) => {
    const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('aprobaciones', { repo: 'perfil', borrador })], idioma: 'es', hash: '#seccion-aprobaciones' });
    const todos = () => { const out = []; (function walk(x) { out.push(x); (x.hijos || []).forEach(walk); })(r.creados.filter((n) => n.attrs.id === 'seccion-aprobaciones').pop()); return out; };
    return { r, todos, texto: () => todos().map((n) => n.textContent || '').join(' | ') };
  };
  const p = await abrir({});
  const sel = p.todos().find((n) => n.tag === 'select' && n.attrs['data-path'] === 'approvals.local_commit');
  assert.ok(sel, 'el selector de quién firma el commit');
  assert.deepStrictEqual(sel.hijos.map((o) => o.attrs.value), ['agent', 'coordinator']);
  assert.strictEqual(sel.value, 'agent', 'sin la clave, el agente');
  assert.match(p.texto(), /Nadie: el agente commitea solo \(de fábrica\)/);
  assert.match(p.texto(), /La coordinadora, antes de cada commit/);
  assert.match(p.texto(), /el agente no puede commitear sin su ok de guardar/);
  const c = await abrir({ approvals: { local_commit: 'coordinator' } });
  assert.strictEqual(c.todos().find((n) => n.tag === 'select' && n.attrs['data-path'] === 'approvals.local_commit').value, 'coordinator');
});

// ── Una persona marca cada criterio como probado a mano (qa.manual_check) ───────────────────────────────
test('7.46 Config_PruebaAMano_SeccionYPedido @story-7.46 @ac-7 @ac-15 — la sección, sus textos en dos lenguas, y lo que propone', async () => {
  const s = ORG.seccionPorId('pruebaAMano');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.rutas, s.necesita], ['team-profile.json', 'perfil', 'harness-config', ['qa'], ['qa.manual_check'], ['qa']]);
  const rev = (borrador) => ORG.revisar({ seccion: 'pruebaAMano', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const ok = rev({ qa: { manual_check: 'required' } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, ORG.formatJson({ ...PERFIL_TYCON, qa: { manual_check: 'required' } }));
  assert.strictEqual(rev({ qa: { manual_check: 'si' } }).ok, false);
  // la pantalla, en las dos lenguas: el título, el selector con sus dos opciones y la ayuda
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const esperado = {
    es: ['Prueba a mano de cada punto', '¿Una persona confirma a mano cada punto?', 'No (de fábrica, recomendado)', 'Sí: no se cierra sin su marca'],
    en: ['Hand-testing each point', 'Does a person confirm each point by hand?', 'No (default, recommended)', 'Yes: it does not close without their mark'],
  };
  for (const idioma of ['es', 'en']) {
    for (const k of ['pantalla.pruebaAManoTitulo', 'pantalla.pruebaAMano', 'pantalla.pruebaAManoNo', 'pantalla.pruebaAManoSi']) assert.ok(esperado[idioma].includes(textos.t(idioma, k)), `${idioma} ${k}: ${textos.t(idioma, k)}`);
    assert.match(textos.t(idioma, 'pantalla.pruebaAManoAyuda'), idioma === 'es' ? /nunca el agente/ : /never the agent/);
    assert.match(ORG.pantalla(idioma), /pruebaAMano: editorPruebaAMano/);
  }
  const p = await pantallaFalsa([seccionPerfil('pruebaAMano', {})]);
  assert.strictEqual(p.error, null);
  const sel = p.todo(p.sec('pruebaAMano')).find((n) => n.tag === 'select');
  assert.ok(sel, 'hay un selector');
  assert.deepStrictEqual(p.todo(sel).filter((n) => n.tag === 'option').map((n) => n.attrs.value), ['', 'required']);
  assert.match(p.textoDe('pruebaAMano'), /nunca el agente/);
  // con qa en el perfil, la capa tiene que pedir la versión que la lee
  const CON = { ...PERFIL_TYCON, qa: { manual_check: 'required' } };
  const bajo = ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.APPROVALS_SINCE)), versionImagen: '2026.10.15.48', doc: CON });
  assert.match(bajo, /todavía no se puede proponer/); assert.match(bajo, /qa/); assert.ok(bajo.includes(`>= ${ORG.QA_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.QA_SINCE)), versionImagen: '2026.10.15.48', doc: CON }), null);
});

// ── La dirección del sitio en cada máquina (site.url del perfil), la que abre el comando de barra org-site ───────────
test('org-site · Config_DireccionSitio_SeccionYPedido — la sección, sus textos en dos lenguas, lo que propone y la versión que pide', async () => {
  const s = ORG.seccionPorId('direccionSitio');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.rutas, s.necesita], ['team-profile.json', 'perfil', 'harness-config', ['site'], ['site.url'], ['site']]);
  const rev = (borrador) => ORG.revisar({ seccion: 'direccionSitio', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const ok = rev({ site: { url: 'https://sitio.acme.example' } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, ORG.formatJson({ ...PERFIL_TYCON, site: { url: 'https://sitio.acme.example' } }));
  assert.strictEqual(rev({ site: { url: 'http://sitio.acme.example' } }).ok, false, 'sin https no');
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const idioma of ['es', 'en']) {
    for (const k of ['pantalla.direccionSitioTitulo', 'pantalla.direccionSitioDescripcion', 'pantalla.direccionSitioAyuda', 'pantalla.para.direccionSitio', 'org.capaSinSite']) assert.ok(textos.t(idioma, k) && textos.t(idioma, k) !== k, `${idioma} ${k}`);
    // sin «https://» escrito: el código de la pantalla no lleva direcciones (T4a)
    assert.match(textos.t(idioma, 'pantalla.direccionSitioAyuda'), /https\)/);
    assert.match(ORG.pantalla(idioma), /direccionSitio: editorDireccionSitio/);
  }
  const p = await pantallaFalsa([seccionPerfil('direccionSitio', {})]);
  assert.strictEqual(p.error, null);
  assert.ok(p.todo(p.sec('direccionSitio')).some((n) => n.tag === 'input'), 'hay un campo');
  // con site en el perfil, la capa tiene que pedir la versión que la lee
  const CON = { ...PERFIL_TYCON, site: { url: 'https://sitio.acme.example' } };
  const bajo = ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.SWITCHES_SINCE)), versionImagen: '2026.10.15.48', doc: CON });
  assert.match(bajo, /todavía no se puede proponer/); assert.match(bajo, /site/); assert.ok(bajo.includes(`>= ${ORG.SITE_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.SITE_SINCE)), versionImagen: '2026.10.15.48', doc: CON }), null);
});

// ── Las sesiones de cada máquina: el tope (coordination.max_working) ───────────────────────────────────────────────────
// El tope es del equipo y va en la pestaña; la carpeta de las firmas del dueño es de cada máquina y no aparece.
test('8.122 T9 · Config_CoordinationCap_SectionAndRequest @story-8.122 @ac-9', async () => {
  const s = ORG.seccionPorId('coordinacion');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.rutas, s.necesita], ['team-profile.json', 'perfil', 'harness-config', ['coordination'], ['coordination.max_working', 'coordination.session_names', 'coordination.max_passes', 'coordination.pass_min_free_pct'], ['coordination']]);
  const rev = (borrador) => ORG.revisar({ seccion: 'coordinacion', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const ok = rev({ coordination: { max_working: 5 } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, ORG.formatJson({ ...PERFIL_TYCON, coordination: { max_working: 5 } }));
  assert.strictEqual(rev({ coordination: { max_working: 0 } }).ok, false, 'fuera de 1-20');
  // la carpeta es de la máquina: el sitio no la escribe en el perfil, y si alguien la pone a mano el lector la rechaza
  assert.doesNotMatch(rev({ coordination: { max_working: 3, owner_folder: '~/firmas' } }).texto, /owner_folder/);
  assert.ok(TC.parse(JSON.stringify({ coordination: { owner_folder: '~/firmas' } })).problems.some((x) => x.path === 'coordination.owner_folder'));
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const idioma of ['es', 'en']) {
    for (const k of ['pantalla.coordinacionTitulo', 'pantalla.coordinacionDescripcion', 'pantalla.coordinacionTope', 'pantalla.coordinacionAyuda', 'pantalla.para.coordinacion', 'org.capaSinCoordination']) {
      assert.ok(textos.t(idioma, k) && textos.t(idioma, k) !== k, `${idioma} ${k}`);
    }
    assert.match(ORG.pantalla(idioma), /coordinacion: editorCoordinacion/);
  }
  const p = await pantallaFalsa([seccionPerfil('coordinacion', {})]);
  assert.strictEqual(p.error, null);
  const campos = p.todo(p.sec('coordinacion')).filter((n) => n.tag === 'input');
  // T-977/T-978: además del tope de sesiones, el tope de pases a la vez y el piso de memoria para dar uno más
  assert.strictEqual(campos.length, 3, 'tres campos: el tope de sesiones, el de pases y el piso de memoria');
  assert.doesNotMatch(p.textoDe('coordinacion'), /owner_folder/);
  const CON = { ...PERFIL_TYCON, coordination: { max_working: 5 } };
  const bajo = ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.QA_SINCE)), versionImagen: '2026.10.15.48', doc: CON });
  assert.match(bajo, /todavía no se puede proponer/); assert.ok(bajo.includes(`>= ${ORG.COORDINATION_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.COORDINATION_SINCE)), versionImagen: '2026.10.15.48', doc: CON }), null);
});

// ── Los topes del camino corto (short_path, @story-8.182) ──────────────────────────────────────────────────────────────
// Los configura cada organización dentro de un máximo (6 y 12). La sección nunca se aplica sola: un cambio de estos topes
// lo aprueba una persona que no sea quien lo propone.

test('T7 Sitio_SeccionCaminoCorto_ExisteConSusTextos @story-8.182 @ac-7', async () => {
  const s = ORG.seccionPorId('caminoCorto');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.rutas, s.necesita, s.noSeAplicaSola],
    ['team-profile.json', 'perfil', 'harness-config', ['short_path'], ['short_path.coordinator_max_files', 'short_path.max_files'], ['short_path'], true]);
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const idioma of ['es', 'en']) {
    for (const k of ['pantalla.caminoCortoTitulo', 'pantalla.caminoCortoDescripcion', 'pantalla.caminoCortoDelegado', 'pantalla.caminoCortoMaximo', 'pantalla.caminoCortoAyuda', 'pantalla.caminoCortoNoSeAplicaSola', 'pantalla.para.caminoCorto', 'org.capaSinShortPath']) {
      assert.ok(textos.t(idioma, k) && textos.t(idioma, k) !== k, `${idioma} ${k}`);
    }
    // los textos dicen el valor por defecto y el máximo de cada tope
    assert.match(textos.t(idioma, 'pantalla.caminoCortoDelegado'), /5/); assert.match(textos.t(idioma, 'pantalla.caminoCortoDelegado'), /6/);
    assert.match(textos.t(idioma, 'pantalla.caminoCortoMaximo'), /8/); assert.match(textos.t(idioma, 'pantalla.caminoCortoMaximo'), /12/);
    // y qué pasa al subirlos: el primero deja más archivos sin revisores, el segundo saca el click aparte
    const ayuda = textos.t(idioma, 'pantalla.caminoCortoAyuda');
    assert.match(ayuda, idioma === 'es' ? /Subir el primero[^.]*revisores/ : /Raising the first[^.]*reviewers/);
    assert.match(ayuda, idioma === 'es' ? /Subir el segundo[^.]*click/ : /Raising the second[^.]*click/);
    assert.match(ORG.pantalla(idioma), /caminoCorto: editorCaminoCorto/);
  }
  const p = await pantallaFalsa([seccionPerfil('caminoCorto', {})]);
  assert.strictEqual(p.error, null);
  const campos = p.todo(p.sec('caminoCorto')).filter((n) => n.tag === 'input').map((n) => n.attrs['data-path']);
  assert.deepStrictEqual(campos, ['short_path.coordinator_max_files', 'short_path.max_files'], 'los dos campos');
  assert.match(p.textoDe('caminoCorto'), /nunca se aplica sola/i);
});

test('T8 Sitio_FueraDeRango_NoSePropone @story-8.182 @ac-8', () => {
  const rev = (borrador) => ORG.revisar({ seccion: 'caminoCorto', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const ok = rev({ short_path: { coordinator_max_files: 4, max_files: 10 } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, ORG.formatJson({ ...PERFIL_TYCON, short_path: { coordinator_max_files: 4, max_files: 10 } }));
  assert.strictEqual(rev({ short_path: { coordinator_max_files: 7 } }).ok, false, 'el delegado pasa de 6');
  assert.strictEqual(rev({ short_path: { max_files: 13 } }).ok, false, 'el máximo pasa de 12');
  assert.strictEqual(rev({ short_path: { max_files: 0 } }).ok, false);
  const cruzado = rev({ short_path: { coordinator_max_files: 6, max_files: 4 } });
  assert.strictEqual(cruzado.ok, false, 'el delegado no pasa del otro');
  assert.ok(cruzado.problems.some((x) => /coordinator_max_files/.test(x.path)), JSON.stringify(cruzado.problems));
});

test('T9 Sitio_CapaVieja_PideVersion @story-8.182 @ac-9', () => {
  const CON = { ...PERFIL_TYCON, short_path: { max_files: 10 } };
  const bajo = ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.COORDINATION_SINCE)), versionImagen: '2026.10.15.48', doc: CON });
  assert.match(bajo, /todavía no se puede proponer/);
  assert.match(bajo, /short_path/);
  assert.ok(bajo.includes(`>= ${ORG.SHORT_PATH_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.SHORT_PATH_SINCE)), versionImagen: '2026.10.15.48', doc: CON }), null);
  // un perfil que no trae la sección no pide la versión
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.COORDINATION_SINCE)), versionImagen: '2026.10.15.48', actual: PERFIL_TYCON, doc: PERFIL_TYCON }), null);
});

test('T10 Sitio_CampoVacio_SacaLaClave @story-8.182 @ac-10', async () => {
  const PERFIL = { ...PERFIL_TYCON, short_path: { coordinator_max_files: 3, max_files: 10 } };
  const rev = (borrador) => ORG.revisar({ seccion: 'caminoCorto', texto: ORG.formatJson(PERFIL), borrador, lectores: { 'harness-config': TC } });
  const uno = rev({ short_path: { coordinator_max_files: 3 } });
  assert.strictEqual(uno.ok, true, JSON.stringify(uno.problems));
  assert.strictEqual(uno.texto, ORG.formatJson({ ...PERFIL_TYCON, short_path: { coordinator_max_files: 3 } }), 'la clave vacía sale, no queda en blanco');
  const ninguno = rev({});
  assert.strictEqual(ninguno.ok, true, JSON.stringify(ninguno.problems));
  assert.strictEqual(ninguno.texto, ORG.formatJson(PERFIL_TYCON), 'sin las dos claves, la sección sale entera');
  // en la pantalla: vaciar el campo saca la clave de lo que se revisa
  const pedidos = [];
  const p = await pantallaFalsa([seccionPerfil('caminoCorto', { short_path: { coordinator_max_files: 3, max_files: 10 } })], { '/api/config/revisar': (cuerpo) => { pedidos.push(cuerpo); return { ok: true, problems: [] }; } });
  const campo = p.todo(p.sec('caminoCorto')).find((n) => n.tag === 'input' && n.attrs['data-path'] === 'short_path.max_files');
  campo.on.input({ target: { value: '' } });
  await p.click('Revisar cambios', 'caminoCorto');
  assert.deepStrictEqual(pedidos.pop().borrador.short_path, { coordinator_max_files: 3 });
});

/** El perfil del equipo por HTTP con Azure de juguete que deja completar, y la organización con «se aplican solos». */
async function conPerfilQueSeAplicaSolo({ politica }, fn) {
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  let ado; let r; let dir;
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'perfil' });
    ado.st.politicas = [{ isEnabled: true, isBlocking: true, type: { displayName: 'Minimum number of reviewers' }, settings: { minimumApproverCount: 1, creatorVoteCounts: politica === 'autor', scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
    ({ r, dir } = await opsPorHttp({ 'team-profile.json': PERFIL_TYCON, 'team-layer.json': capa(ORG.SHORT_PATH_SINCE), 'team-repos.json': TR_BASE }));
    ado.st.permitirCompletar = true;
    ado.st.alCompletar = (p) => { const s = r.ref(p.sourceRefName); spawnSync('git', ['update-ref', 'refs/heads/main', s], { cwd: r.bare }); };
    const remotos = { perfil: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'perfil', web: 'https://dev.azure.com/acme/Proy/_git/perfil' } };
    const config = opsBase({ site: { maintainers: [LEAD], auto_apply: true } });
    const espejo = buzonConMaquinas({ 'mac-1': '2026.11.08.99', 'mac-2': '2026.11.08.99' });
    await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': config }), perfil: dir, config, espejo }), env: { ...PERFIL_ENV, SITE_PROFILE_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { azure: ado.base } } }, async (ctx) => {
      const lead = await ctx.entrar(LEAD); const tok = await ctx.token(lead);
      const estado = async () => (await ctx.h.pedir('/api/config', { cookie: lead })).json;
      const revisar = async (id, borrador) => (await ctx.escribir('/api/config/revisar', lead, tok, { seccion: id, borrador })).json;
      const proponer = async (id, texto) => { const s = (await estado()).secciones.find((x) => x.id === id); return (await ctx.escribir('/api/config/proponer', lead, tok, { seccion: id, texto, oid: s.oid })).json; };
      await fn({ ...ctx, ado, r, estado, revisar, proponer });
    });
  } finally { await cerrarTodos(ado, r); }
}

test('T11 Sitio_AutoAplicar_EstaSeccionEspera @story-8.182 @ac-12', { skip: SIN_BACKEND, timeout: 120000 }, async () => {
  // la rama deja que quien propone apruebe: las demás secciones se aplican solas; ésta queda con «Proponer» apagado
  await conPerfilQueSeAplicaSolo({ politica: 'autor' }, async ({ estado, revisar, proponer, ado, r }) => {
    const e = await estado();
    const p = e.proponer.perfil;
    assert.ok(p.porSeccion && p.porSeccion.caminoCorto, JSON.stringify(p));
    assert.strictEqual(p.porSeccion.caminoCorto.habilitado, false, JSON.stringify(p.porSeccion.caminoCorto));
    assert.match(p.porSeccion.caminoCorto.motivo, /Allow requestors to approve their own changes/);
    const rev = await revisar('caminoCorto', { short_path: { max_files: 10 } });
    assert.strictEqual(rev.ok, true, JSON.stringify(rev.problems));
    const antes = r.ref('refs/heads/main');
    const no = await proponer('caminoCorto', rev.texto);
    assert.strictEqual(no.ok, false, JSON.stringify(no));
    assert.strictEqual(r.ref('refs/heads/main'), antes, 'main no cambió');
    // la otra sección del mismo archivo sí se aplica sola
    const otra = await revisar('oficina', { office: { quiet_minutes: 20 } });
    const si = await proponer('oficina', otra.texto);
    assert.strictEqual(si.codigo, 'aplicado', JSON.stringify(si));
    assert.strictEqual(ado.st.pedidos.length, 1);
  });
  // la rama pide un revisor que no sea quien propone: abre el pedido, no lo completa, y la pantalla dice que espera
  await conPerfilQueSeAplicaSolo({ politica: 'otro' }, async ({ estado, revisar, proponer, ado, r }) => {
    const p = (await estado()).proponer.perfil.porSeccion.caminoCorto;
    assert.deepStrictEqual([p.habilitado, p.aplicaSolo], [true, false], JSON.stringify(p));
    assert.match(p.motivoAplicar, /nunca se aplica sola/i);
    const rev = await revisar('caminoCorto', { short_path: { max_files: 10 } });
    const antes = r.ref('refs/heads/main');
    const abierto = await proponer('caminoCorto', rev.texto);
    assert.strictEqual(abierto.ok, true, JSON.stringify(abierto));
    assert.notStrictEqual(abierto.codigo, 'aplicado');
    assert.strictEqual(ado.llamadas.filter((l) => l.method === 'PATCH').length, 0, 'nadie lo completó');
    assert.strictEqual(r.ref('refs/heads/main'), antes);
    assert.strictEqual(JSON.parse(r.archivoEn(ado.st.pedidos[0].sourceRefName, 'team-profile.json')).short_path.max_files, 10);
  });
});

// 🔴 Falla con: el estado de «Proponer» de la sección que nunca se aplica sola consultado con el nombre de hoy del perfil
// cuando el repo todavía usa el de antes: una política con filtro de ruta a perfil-equipo.json lo apagaba, y el servidor
// igual aceptaba la propuesta (hallazgo del pase adversarial, prueba promovida).
test('T11b Sitio_SeccionQueEspera_ConElNombreViejoDelPerfil @story-8.182 @ac-12', { skip: SIN_BACKEND, timeout: 120000 }, async () => {
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  let ado; let r; let dir;
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'perfil' });
    ado.st.politicas = [{ isEnabled: true, isBlocking: true, type: { displayName: 'Required reviewers' },
      settings: { minimumApproverCount: 1, creatorVoteCounts: false, addedFilesOnly: false, requiredReviewerIds: ['grupo'], filenamePatterns: ['/perfil-equipo.json'], scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
    ({ r, dir } = await opsPorHttp({ 'perfil-equipo.json': {}, 'team-layer.json': capa(ORG.SHORT_PATH_SINCE), 'team-repos.json': TR_BASE }));
    const remotos = { perfil: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'perfil', web: 'https://dev.azure.com/acme/Proy/_git/perfil' } };
    const config = opsBase();
    await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': config }), perfil: dir, config }), env: { ...PERFIL_ENV, SITE_PROFILE_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { azure: ado.base } } }, async (ctx) => {
      const lead = await ctx.entrar(LEAD);
      const e = (await ctx.h.pedir('/api/config', { cookie: lead })).json;
      assert.strictEqual(e.secciones.find((x) => x.id === 'caminoCorto').archivo, 'perfil-equipo.json');
      const p = e.proponer.perfil.porSeccion.caminoCorto;
      assert.strictEqual(p.habilitado, true, JSON.stringify(p));
    });
  } finally { await cerrarTodos(ado, r); }
});

// ── Los nombres de las sesiones nuevas (coordination.session_names) ─────────────────────────────────────────────────────
// El sitio elige para la organización «como hoy» o un tema de fábrica; la lista propia de cada dev va en su máquina y la
// arma su sesión. Una lista escrita a mano en el perfil se muestra y no se pisa.
test('Config_SessionNames_ThemeFromTheSite', async () => {
  assert.deepStrictEqual(ORG.seccionPorId('coordinacion').rutas, ['coordination.max_working', 'coordination.session_names', 'coordination.max_passes', 'coordination.pass_min_free_pct']);
  const rev = (borrador) => ORG.revisar({ seccion: 'coordinacion', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const ok = rev({ coordination: { session_names: 'rivers' } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, ORG.formatJson({ ...PERFIL_TYCON, coordination: { session_names: 'rivers' } }));
  assert.strictEqual(rev({ coordination: { session_names: 'dinosaurios' } }).ok, false, 'un tema que no existe no se propone');
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const temas = Object.keys(TC.temasDeSesion());
  assert.ok(temas.length >= 3, temas.join(','));
  for (const idioma of ['es', 'en']) {
    for (const k of ['pantalla.nombresTitulo', 'pantalla.nombresAyuda', 'pantalla.nombresDeDonde', 'pantalla.nombresComoHoy', 'pantalla.nombresEjemplo', 'pantalla.nombresEjemploComoHoy', 'pantalla.nombresListaPropiaOpcion', 'pantalla.nombresUnoPorRenglon', 'org.capaSinNombresDeSesion', ...temas.map((id) => `pantalla.nombresTema.${id}`)]) {
      assert.ok(textos.t(idioma, k) && textos.t(idioma, k) !== k, `${idioma} ${k}`);
    }
  }
  // la pantalla: un selector con «como hoy», cada tema y «Lista propia», y el ejemplo de los nombres (la
  // lista propia se escribe acá; el texto que la mandaba a la sesión ya no está)
  let p = await pantallaFalsa([seccionPerfil('coordinacion', { coordination: { session_names: 'animals' } })]);
  assert.strictEqual(p.error, null);
  const sel = p.todo(p.sec('coordinacion')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'coordination.session_names');
  assert.ok(sel, 'hay un selector de nombres');
  assert.deepStrictEqual(sel.hijos.map((o) => o.attrs.value), ['', ...temas, '__propia']);
  assert.strictEqual(sel.value, 'animals');
  const texto = p.textoDe('coordinacion');
  assert.ok(texto.includes(`Así salen: ${TC.temasDeSesion().animals.slice(0, 5).join(', ')}`), texto);
  assert.doesNotMatch(texto, /pedísela a tu sesión/);
  // una lista escrita en el perfil: «Lista propia», con su campo de un nombre por renglón
  p = await pantallaFalsa([seccionPerfil('coordinacion', { coordination: { session_names: ['Norte', 'Sur'] } })]);
  const sel2 = p.todo(p.sec('coordinacion')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'coordination.session_names');
  assert.strictEqual(sel2.value, '__propia');
  assert.strictEqual(p.todo(p.sec('coordinacion')).find((n) => n.tag === 'textarea').textContent, 'Norte\nSur');
  assert.match(p.textoDe('coordinacion'), /Así salen: Norte, Sur/);
  // elegir un tema y volver a la lista repone la lista en lo que se revisa
  const pedidos = [];
  p = await pantallaFalsa([seccionPerfil('coordinacion', { coordination: { session_names: ['Norte', 'Sur'] } })], { '/api/config/revisar': (cuerpo) => { pedidos.push(cuerpo); return { ok: true, problems: [] }; } });
  const sel3 = p.todo(p.sec('coordinacion')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'coordination.session_names');
  const cambiar = (x) => { sel3.value = x; (sel3.on.change || sel3.onchange)({ target: sel3 }); };
  cambiar('animals'); cambiar(''); cambiar('__propia');
  await p.click('Revisar cambios', 'coordinacion');
  assert.deepStrictEqual(pedidos.pop().borrador.coordination.session_names, ['Norte', 'Sur']);
  // la capa: proponer los nombres pide la versión que los lee; el tope solo no la pide
  const CON = { ...PERFIL_TYCON, coordination: { max_working: 5, session_names: 'trees' } };
  const bajo = ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.COORDINATION_SINCE)), versionImagen: '2026.10.15.48', actual: { ...PERFIL_TYCON, coordination: { max_working: 5 } }, doc: CON });
  assert.match(bajo, /coordination\.session_names/); assert.ok(bajo.includes(`>= ${ORG.SESSION_NAMES_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.SESSION_NAMES_SINCE)), versionImagen: '2026.10.15.48', doc: CON }), null);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.COORDINATION_SINCE)), versionImagen: '2026.10.15.48', actual: PERFIL_TYCON, doc: { ...PERFIL_TYCON, coordination: { max_working: 5 } } }), null);
});

// ── Frenos y medidores (switches) ─────────────────────────────────────────────────────────────────────────────────────
// Un freno sólo se enciende desde el sitio (sus opciones: de fábrica o encendido); un medidor, además, se apaga. Un freno
// «apagado» escrito a mano no se propone: el lector lo nombra. Y el aviso de espera se apaga desde su propia sección.
test('Config_Switches_SectionOnlyTurnsBrakesOn', async () => {
  const s = ORG.seccionPorId('interruptores');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.necesita], ['team-profile.json', 'perfil', 'harness-config', ['switches'], ['switches']]);
  const rev = (borrador) => ORG.revisar({ seccion: 'interruptores', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const ok = rev({ switches: { session_guard: 'on', response_meter: 'off' } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, ORG.formatJson({ ...PERFIL_TYCON, switches: { session_guard: 'on', response_meter: 'off' } }));
  const apagar = rev({ switches: { test_scope_guard: 'off' } });
  assert.strictEqual(apagar.ok, false, 'un freno apagado no se propone');
  assert.ok(apagar.problems.some((x) => x.path === 'switches.test_scope_guard' && /TYCON_TEST_SCOPE_GUARD=0/.test(x.message)), JSON.stringify(apagar.problems));
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const claves = ['pantalla.interruptoresTitulo', 'pantalla.interruptoresDescripcion', 'pantalla.para.interruptores', 'org.capaSinSwitches', 'pantalla.esperaEncendido'];
  for (const k of Object.keys(TC.SWITCHES)) claves.push(`pantalla.interruptor.${k}`, `pantalla.interruptorAyuda.${k}`);
  for (const idioma of ['es', 'en']) {
    for (const k of claves) assert.ok(textos.t(idioma, k) && textos.t(idioma, k) !== k, `${idioma} ${k}`);
    assert.match(ORG.pantalla(idioma), /interruptores: editorInterruptores/);
  }
  const p = await pantallaFalsa([seccionPerfil('interruptores', {})]);
  assert.strictEqual(p.error, null);
  const sels = p.todo(p.sec('interruptores')).filter((n) => n.tag === 'select');
  assert.strictEqual(sels.length, Object.keys(TC.SWITCHES).length, 'un selector por interruptor');
  const valores = (sel) => p.todo(sel).filter((n) => n.tag === 'option').map((n) => n.attrs.value);
  const porRuta = Object.fromEntries(sels.map((sel) => [sel.attrs['data-path'], valores(sel)]));
  for (const [k, sw] of Object.entries(TC.SWITCHES)) {
    assert.deepStrictEqual(porRuta[`switches.${k}`], sw.brake ? ['', 'on'] : ['', 'on', 'off'], k);
  }
  const CON = { ...PERFIL_TYCON, switches: { session_guard: 'on' } };
  const bajo = ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.COORDINATION_SINCE)), versionImagen: '2026.10.15.48', doc: CON });
  assert.match(bajo, /todavía no se puede proponer/); assert.ok(bajo.includes(`>= ${ORG.SWITCHES_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.SWITCHES_SINCE)), versionImagen: '2026.10.15.48', doc: CON }), null);
  // el aviso de espera apagado por la organización pide la versión que lee la clave
  assert.strictEqual(ORG.versionQuePide({ wait_notice: { enabled: false } }).version, ORG.WAIT_NOTICE_ENABLED_SINCE);
  assert.strictEqual(ORG.versionQuePide({ wait_notice: { minutes: 7 } }).version, ORG.WAIT_NOTICE_SINCE);
});

// ── Cómo se actualiza el freno de producción (guard.update) y la firma delegada (approvals.delegated_signing) ──────
// Cada organización elige cuánto riesgo toma; lo de fábrica es lo más seguro, y cada valor se explica con su costo donde
// la persona elige.
test('8.88 T48 · Site_GuardUpdate_ShowsBothOptionsWithCosts @story-8.88 @ac-28', async () => {
  const s = ORG.seccionPorId('frenoProduccion');
  assert.ok(s, 'la sección existe');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.rutas, s.necesita], ['team-profile.json', 'perfil', 'harness-config', ['guard'], ['guard.update'], ['guard']]);
  for (const idioma of ['es', 'en']) assert.match(ORG.pantalla(idioma), /frenoProduccion: editorFrenoProduccion/);
  const p = await pantallaFalsa([seccionPerfil('frenoProduccion', {})]);
  assert.strictEqual(p.error, null);
  const sel = p.todo(p.sec('frenoProduccion')).find((n) => n.tag === 'select');
  assert.ok(sel, 'hay un selector');
  assert.deepStrictEqual(p.todo(sel).filter((n) => n.tag === 'option').map((n) => n.attrs.value), ['', 'auto']);
  assert.match(p.textoDe('frenoProduccion'), /con la contraseña de la persona \(de fábrica\)/i);
  assert.match(p.textoDe('frenoProduccion'), /solo, desde la versión publicada/i);
  assert.match(p.textoDe('frenoProduccion'), /la persona de esa máquina escribe su contraseña/);
  assert.match(p.textoDe('frenoProduccion'), /un freno publicado más flojo llega sin que nadie lo apruebe en esa máquina/);
  assert.match(p.textoDe('frenoProduccion'), /cualquier programa que corra con tu usuario puede pedir esa actualización/);
});

test('8.88 T49 · Site_GuardUpdate_ProposesProfileKeyValidated @story-8.88 @ac-28', () => {
  const rev = (borrador) => ORG.revisar({ seccion: 'frenoProduccion', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  const ok = rev({ guard: { update: 'auto' } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.strictEqual(ok.texto, ORG.formatJson({ ...PERFIL_TYCON, guard: { update: 'auto' } }));
  // la capa tiene que pedir la versión que lee la clave
  const CON = { ...PERFIL_TYCON, guard: { update: 'auto' } };
  const bajo = ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.QA_SINCE)), versionImagen: '2026.10.15.48', doc: CON });
  assert.match(bajo, /todavía no se puede proponer/); assert.ok(bajo.includes(`>= ${ORG.GUARD_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.GUARD_SINCE)), versionImagen: '2026.10.15.48', doc: CON }), null);
});

test('8.88 T50 · Site_GuardUpdate_InvalidValueCannotBeProposed @story-8.88 @ac-28', () => {
  const malo = ORG.revisar({ seccion: 'frenoProduccion', texto: ORG.formatJson(PERFIL_TYCON), borrador: { guard: { update: 'si' } }, lectores: { 'harness-config': TC } });
  assert.strictEqual(malo.ok, false);
  assert.ok(malo.problems.some((p) => p.path === 'guard.update' && p.message), JSON.stringify(malo.problems));
});

test('8.88 T51 · Site_Approvals_DelegatedSigningSelector_DefaultOff @story-8.88 @ac-29', async () => {
  assert.ok(ORG.seccionPorId('aprobaciones').rutas.includes('approvals.delegated_signing'));
  const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora' } })]);
  assert.strictEqual(p.error, null);
  // desde la 8.116 es la fila de refresh-after-main en la tabla de firmas: a la ventana, delegada o sólo del dueño
  const sel = p.todo(p.sec('aprobaciones')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'approvals.firma.refresh-after-main');
  assert.ok(sel, 'hay un selector de firma delegada');
  assert.deepStrictEqual(p.todo(sel).filter((n) => n.tag === 'option').map((n) => n.attrs.value), ['', 'delegada', 'dueno']);
  assert.strictEqual(sel.attrs.value || '', '', 'de fábrica, apagada');
  assert.match(p.textoDe('aprobaciones'), /Aflojar un control siempre lo aprueba una persona, con un click \(en Codex, en su terminal\), y la emergencia sólo en su terminal: no se delega\./);
  const rev = ORG.revisar({ seccion: 'aprobaciones', texto: ORG.formatJson(PERFIL_TYCON), borrador: { approvals: { relay_session: 'coordinadora', delegated_signing: 'refresh-after-main' } }, lectores: { 'harness-config': TC } });
  assert.strictEqual(rev.ok, true, JSON.stringify(rev.problems));
  const prendida = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: 'refresh-after-main' } })]);
  assert.match(prendida.textoDe('aprobaciones'), /Refirmar un pull request después de traer main ya no se firma: si es lo que el dueño firmó más lo que trajo main/);
  assert.match(prendida.textoDe('aprobaciones'), /Aflojar un control siempre lo aprueba una persona/);
});

test('8.88 T52 · Site_Approvals_WarnsWhenNoRelaySession @story-8.88 @ac-29', async () => {
  const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { delegated_signing: 'refresh-after-main' } })]);
  assert.strictEqual(p.error, null);
  assert.match(p.textoDe('aprobaciones'), /no sirve hasta designar la sesión que reenvía/);
});

// ── la firma delegada en lista ─────────────────────────────────────────────────────────────────
const selectorDeFirma = (p, id = 'refresh-after-main') => p.todo(p.sec('aprobaciones')).find((n) => n.tag === 'select' && n.attrs['data-path'] === `approvals.firma.${id}`);
const borradorAlRevisar = async (p) => { await p.click('Revisar cambios', 'aprobaciones'); return p.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop().cuerpo.borrador; };

// T36 SiteConfig_SelectorDe888_LeeLaLista @story-8.116 @ac-36
// 🔴 Falla con: el selector que compara con el valor suelto y muestra «apagada» una lista que lo contiene.
test('8.116 T36 SiteConfig_SelectorDe888_LeeLaLista', async () => {
  for (const [firma, prendida] of [['refresh-after-main', true], [['refresh-after-main', 'adversarial-skip'], true], [['adversarial-skip'], false], [undefined, false]]) {
    const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', ...(firma === undefined ? {} : { delegated_signing: firma }) } })]);
    assert.strictEqual(p.error, null);
    assert.strictEqual(selectorDeFirma(p).value || '', prendida ? 'delegada' : '', JSON.stringify(firma));
    assert.strictEqual(/Refirmar un pull request después de traer main ya no se firma/.test(p.textoDe('aprobaciones')), prendida, JSON.stringify(firma));
  }
});

// una firma que no se corre desde otra sesión: delegada, dice que no rinde; a la ventana, que no se puede delegar
test('SiteConfig_Firma_DelegadaSinOtraSesion_DiceQueNoRinde', async () => {
  // las firmas que no se corren desde otra sesión son todas de nivel 2 o más: van en el bloque de la excepción, que dice
  // que no se delega, delegadas o no, y su selector no ofrece delegarlas
  const enSuBloque = (p) => {
    const nodos = p.todo(p.sec('aprobaciones')).filter((n) => n.attrs['data-nivel-bloque'] || n.attrs['data-firma-grupo']);
    const i = nodos.findIndex((n) => n.attrs['data-firma-grupo'] === 'adversarial-skip');
    const bloque = nodos.slice(0, i).reverse().find((n) => n.attrs['data-nivel-bloque']);
    return { fila: nodos[i], bloque };
  };
  const delegada = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['adversarial-skip'] } })]);
  assert.strictEqual(delegada.error, null);
  for (const p of [delegada, await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora' } })])]) {
    const { fila, bloque } = enSuBloque(p);
    assert.strictEqual(bloque.attrs['data-nivel-bloque'], '2');
    assert.match(p.todo(bloque).map((n) => n.textContent || '').join(' '), /no se delega/);
    assert.doesNotMatch(p.todo(fila).map((n) => n.textContent || '').join(' '), /está delegada/);
    assert.ok(!selectorDeFirma(p, 'adversarial-skip').hijos.some((o) => o.attrs.value === 'delegada'), 'no ofrece delegarla');
  }
});

// T44 SiteConfig_SelectorDe888_ConservaLaLista @story-8.116 @ac-43
// 🔴 Falla con: el selector que, al tocarlo, pisa la lista con el valor suelto y borra lo que no muestra.
test('8.116 T44 SiteConfig_SelectorDe888_ConservaLaLista', async () => {
  let p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['refresh-after-main', 'adversarial-skip'] } })]);
  selectorDeFirma(p).on.change({ target: { value: '' } });
  assert.deepStrictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, ['adversarial-skip'], 'apagar saca sólo refresh-after-main');
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['adversarial-skip'] } })]);
  selectorDeFirma(p).on.change({ target: { value: 'delegada' } });
  assert.deepStrictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, ['refresh-after-main', 'adversarial-skip'], 'prender lo agrega, primero');
  // prender y apagar deja el mismo orden: no cuenta como un cambio
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['refresh-after-main', 'adversarial-skip'] } })]);
  selectorDeFirma(p).on.change({ target: { value: '' } });
  selectorDeFirma(p).on.change({ target: { value: 'delegada' } });
  assert.deepStrictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, ['refresh-after-main', 'adversarial-skip']);
  // la lista con «off» sola es ninguna: prender da el valor suelto, nunca ['off', 'refresh-after-main']
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['off'] } })]);
  assert.strictEqual(selectorDeFirma(p).value || '', '');
  selectorDeFirma(p).on.change({ target: { value: 'delegada' } });
  assert.strictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, 'refresh-after-main');
  // un valor suelto distinto de refresh-after-main no se pisa: prender lo suma, apagar lo deja
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: 'adversarial-skip' } })]);
  assert.strictEqual(selectorDeFirma(p).value || '', '');
  selectorDeFirma(p).on.change({ target: { value: 'delegada' } });
  assert.deepStrictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, ['refresh-after-main', 'adversarial-skip']);
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: 'adversarial-skip' } })]);
  selectorDeFirma(p).on.change({ target: { value: '' } });
  assert.strictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, 'adversarial-skip');
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['refresh-after-main'] } })]);
  selectorDeFirma(p).on.change({ target: { value: '' } });
  assert.strictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, undefined, 'la lista que queda vacía se saca');
  // con el valor suelto, como hoy
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora' } })]);
  selectorDeFirma(p).on.change({ target: { value: 'delegada' } });
  assert.strictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, 'refresh-after-main');
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: 'refresh-after-main' } })]);
  selectorDeFirma(p).on.change({ target: { value: '' } });
  assert.strictEqual((await borradorAlRevisar(p)).approvals.delegated_signing, undefined);
});

// T29 SiteConfig_Aprobaciones_FirmasYMaquinas @story-8.116 @ac-26
// 🔴 Falla con: una firma del catálogo sin fila, algo marcado de fábrica, «delegada» ofrecida para lo sólo del dueño o
// lo que no se firma desde otra sesión, o una huella del buzón que no se ofrece.
test('8.116 T29 SiteConfig_Aprobaciones_FirmasYMaquinas', async () => {
  const SIG = require(path.join(ROOT, 'scripts', 'lib', 'signatures.js'));
  const opciones = (p, id) => p.todo(selectorDeFirma(p, id)).filter((n) => n.tag === 'option').map((n) => n.attrs.value);
  // perfil vacío: una fila por firma, ninguna marcada, y ninguna máquina
  let p = await pantallaFalsa([seccionPerfil('aprobaciones', {})]);
  assert.strictEqual(p.error, null);
  for (const f of SIG.SIGNATURES.filter((x) => !esRetirada(x.id))) {
    const sel = selectorDeFirma(p, f.id);
    assert.ok(sel, `la firma ${f.id} tiene su fila`);
    assert.strictEqual(sel.value || '', '', `${f.id}: sin elegir nada`);
    // se ofrece delegar sólo la rutina que se firma desde otra sesión
    // las que la coordinadora firma de fábrica (T-949) no ofrecen «delegada»: ya lo están sin elegir nada
    const deFabrica = SIG.DELEGADAS_POR_DEFECTO.includes(f.id);
    assert.deepStrictEqual(opciones(p, f.id), !deFabrica && f.otherSession === 'yes' && SIG.delegatedLevel(f.id) === 1 ? ['', 'delegada', 'dueno'] : ['', 'dueno'], f.id);
  }
  // la etiqueta de lo de fábrica: la coordinadora para las cuatro de T-949, la ventana para las demás
  const deFabricaTexto = (q, id) => p.todo(selectorDeFirma(q, id)).find((n) => n.tag === 'option' && n.attrs.value === '').textContent;
  assert.match(deFabricaTexto(p, 'compare-waiver'), /A la coordinadora \(de fábrica\)/);
  assert.match(deFabricaTexto(p, 'lost-run:particion'), /A la coordinadora \(de fábrica\)/);
  assert.match(deFabricaTexto(p, 'plan-approval'), /A la ventana del dueño \(de fábrica\)/);
  // owner_only de la firma madre alcanza a su forma: lost-run:particion vuelve a la ventana
  const soloLost = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { owner_only: ['lost-run'] } })]);
  assert.match(deFabricaTexto(soloLost, 'lost-run:particion'), /A la ventana del dueño \(de fábrica\)/);
  assert.match(p.textoDe('aprobaciones'), /Lo delegado no está protegido contra un agente/);
  assert.match(p.textoDe('aprobaciones'), /Ninguna máquina todavía\./);
  // con una firma sólo del dueño: no se ofrece delegarla
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', owner_only: ['plan-approval'] } })]);
  assert.strictEqual(selectorDeFirma(p, 'plan-approval').value, 'dueno');
  assert.deepStrictEqual(opciones(p, 'plan-approval'), ['', 'dueno']);
  // con dos máquinas vistas en el buzón, con su huella: se ofrecen, y la que ya está en la lista no se repite
  const extras = ORG.extrasDeAprobaciones({ maquinas: {
    'maq-a': { estado: 'informa', correo: 'dev-a@ejemplo.test', machine_id: 'abcdefabcdefabcd', corridas: 1 },
    'maq-b': { estado: 'no_informa', motivo: 'x', machine_id: '0123456789abcdef', corridas: 0 },
    'maq-c': { estado: 'informa', correo: 'dev-c@ejemplo.test', corridas: 0 },
  } });
  assert.deepStrictEqual(extras.maquinas, [{ id: 'abcdefabcdefabcd', carpeta: 'maq-a', nombre: 'maq-a' }, { id: '0123456789abcdef', carpeta: 'maq-b', nombre: 'maq-b' }]);
  assert.deepStrictEqual(extras.sinHuella, [{ carpeta: 'maq-c', motivo: null }], 'la que informó sin huella se cuenta');
  assert.ok(!JSON.stringify(extras).includes('@'), 'ningún correo llega a la pantalla');
  p = await pantallaFalsa([{ ...seccionPerfil('aprobaciones', { approvals: { delegated_machines: [{ id: '0123456789abcdef', label: 'la de prueba' }] } }), extras }]);
  const texto = p.textoDe('aprobaciones');
  assert.match(texto, /maq-a · abcdefabcdefabcd/);
  assert.ok(!/maq-b · 0123456789abcdef/.test(texto), 'la que ya está en la lista no se ofrece de nuevo');
  assert.match(texto, /informaron sin huella/);
  assert.match(texto, /maq-c: no mandó la huella/);
  await p.click('Agregar', 'aprobaciones');
  assert.deepStrictEqual((await borradorAlRevisar(p)).approvals.delegated_machines, [{ id: '0123456789abcdef', label: 'la de prueba' }, { id: 'abcdefabcdefabcd', label: 'maq-a' }]);
  // agregar por huella: lo escrito en los dos campos entra a la lista
  p = await pantallaFalsa([seccionPerfil('aprobaciones', {})]);
  const campoDe = (ruta) => p.todo(p.sec('aprobaciones')).find((n) => n.tag === 'input' && n.attrs['data-path'] === ruta);
  campoDe('approvals.delegated_machines.nueva.id').on.input({ target: { value: ' fedcbafedcbafedc ' } });
  campoDe('approvals.delegated_machines.nueva.label').on.input({ target: { value: 'Mac de prueba' } });
  await p.click('Agregar por huella', 'aprobaciones');
  assert.deepStrictEqual((await borradorAlRevisar(p)).approvals.delegated_machines, [{ id: 'fedcbafedcbafedc', label: 'Mac de prueba' }]);
  // dos carpetas con la misma huella: choque a la vista, sin el botón; el nombre propuesto, en la forma del lector
  const choque = ORG.extrasDeAprobaciones({ maquinas: {
    'maq-a': { estado: 'informa', correo: 'dev-a@ejemplo.test', machine_id: 'abcdefabcdefabcd', corridas: 1 },
    'maq-z': { estado: 'informa', correo: 'dev-z@ejemplo.test', machine_id: 'abcdefabcdefabcd', corridas: 1 },
    'maq-x': { estado: 'no_informa', motivo: 'x', machine_id_motivo: 'no se pudo leer el id del sistema', corridas: 0 },
  } });
  assert.deepStrictEqual(choque.maquinas, [{ id: 'abcdefabcdefabcd', carpeta: 'maq-a', nombre: 'maq-a', choque: ['maq-a', 'maq-z'] }]);
  assert.deepStrictEqual(choque.sinHuella, [{ carpeta: 'maq-x', motivo: 'no se pudo leer el id del sistema' }]);
  p = await pantallaFalsa([{ ...seccionPerfil('aprobaciones', {}), extras: choque }]);
  assert.match(p.textoDe('aprobaciones'), /La huella abcdefabcdefabcd la mandan varias carpetas \(maq-a, maq-z\)/);
  assert.ok(!p.todo(p.sec('aprobaciones')).some((n) => n.tag === 'button' && n.textContent === 'Agregar'), 'el choque no se agrega con un clic');
  assert.match(p.textoDe('aprobaciones'), /maq-x: no se pudo leer el id del sistema/);
  assert.strictEqual(ORG.nombreDeMaquina('maq/rara:<b>' + 'x'.repeat(50)), ('maqrarab' + 'x'.repeat(50)).slice(0, 40));
  assert.ok(/^[\p{L}\p{N} ._()-]{1,40}$/u.test(ORG.nombreDeMaquina('maq-a-11111111')));
  // en inglés, los mismos textos traducidos
  p = await pantallaFalsa([seccionPerfil('aprobaciones', {})]);
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const k of ['pantalla.firmasTitulo', 'pantalla.firmaVentana', 'pantalla.firmaDelegadaOpcion', 'pantalla.firmaSoloDueno', 'pantalla.firmaVentanaCosto', 'pantalla.firmaDelegadaOpcionCosto',
    'pantalla.firmaSoloDuenoCosto', 'pantalla.maquinasTitulo', 'pantalla.maquinasAyuda', 'pantalla.maquinasHuella', 'pantalla.maquinasAgregarPorHuella']) {
    const es = textos.t('es', k); const en = textos.t('en', k);
    assert.ok(es && en && es !== k && en !== k && es !== en, `${k} existe y está traducida`);
  }
  assert.match(textos.t('en', 'pantalla.firmaDelegadaOpcionCosto'), /not protected against an agent/);
});

// T30 SiteConfig_Aprobaciones_ProponePedido @story-8.116 @ac-27
// 🔴 Falla con: un cambio de la tabla que escribe otra cosa que las cuatro hojas, o que el lector no valida.
test('8.116 T30 SiteConfig_Aprobaciones_ProponePedido', async () => {
  const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora' } })]);
  selectorDeFirma(p, 'plan-approval').on.change({ target: { value: 'delegada' } });
  selectorDeFirma(p, 'compare-waiver').on.change({ target: { value: 'delegada' } });
  selectorDeFirma(p, 'critical-waiver').on.change({ target: { value: 'dueno' } });
  const b = await borradorAlRevisar(p);
  assert.deepStrictEqual(b.approvals, { relay_session: 'coordinadora', delegated_signing: ['plan-approval', 'compare-waiver'], owner_only: ['critical-waiver'] });
  // pasar lo delegado a sólo del dueño lo saca de la otra lista: nunca queda en las dos
  selectorDeFirma(p, 'compare-waiver').on.change({ target: { value: 'dueno' } });
  const b2 = await borradorAlRevisar(p);
  assert.deepStrictEqual([b2.approvals.delegated_signing, b2.approvals.owner_only], [['plan-approval'], ['critical-waiver', 'compare-waiver']], 'la lista que ya era lista sigue siéndolo');
  // el lector lo valida, con las máquinas, y el pedido toca sólo approvals
  const borrador = { approvals: { ...b2.approvals, delegated_machines: [{ id: 'abcdefabcdefabcd', label: 'la de prueba' }] } };
  const rev = ORG.revisar({ seccion: 'aprobaciones', texto: ORG.formatJson(PERFIL_TYCON), borrador, lectores: { 'harness-config': TC } });
  assert.strictEqual(rev.ok, true, JSON.stringify(rev.problems));
  const nuevo = JSON.parse(rev.texto);
  assert.deepStrictEqual(nuevo.approvals, { ...(PERFIL_TYCON.approvals || {}), ...borrador.approvals });
  for (const k of Object.keys(PERFIL_TYCON)) if (k !== 'approvals') assert.deepStrictEqual(nuevo[k], PERFIL_TYCON[k], `${k} queda como estaba`);
  // una huella mal escrita no se propone
  const malo = ORG.revisar({ seccion: 'aprobaciones', texto: ORG.formatJson(PERFIL_TYCON), borrador: { approvals: { delegated_machines: [{ id: 'no-es-huella', label: 'x' }] } }, lectores: { 'harness-config': TC } });
  assert.strictEqual(malo.ok, false);
  assert.ok(malo.problems.some((x) => x.path === 'approvals.delegated_machines'), JSON.stringify(malo.problems));
});

// T45 OrgConfig_CapaPideLaVersionDeLaLista @story-8.116 @ac-44
// 🔴 Falla con: una lista o la lista de máquinas propuestas a una capa que sólo pide la versión del valor suelto.
test('8.116 T45 OrgConfig_CapaPideLaVersionDeLaLista', () => {
  const gate = (approvals, version) => ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(version)), versionImagen: '2026.10.15.48', doc: { ...PERFIL_TYCON, approvals } });
  assert.ok(ORG.DELEGATED_LIST_SINCE, 'la constante existe');
  // se decide por el valor, no por la forma: un valor suelto nuevo tampoco lo lee el lector de una sola opción
  for (const approvals of [{ delegated_signing: ['refresh-after-main'] }, { delegated_signing: 'adversarial-skip' }, { delegated_signing: 'critical-waiver' },
    { delegated_machines: [{ id: '0123456789abcdef', label: 'Mac de ejemplo' }] }]) {
    const bajo = gate(approvals, ORG.GUARD_SINCE);
    assert.match(String(bajo), /todavía no se puede proponer/, JSON.stringify(approvals));
    assert.ok(String(bajo).includes(`>= ${ORG.DELEGATED_LIST_SINCE}`), bajo);
  }
  // lo que lee el lector de una sola opción sigue pidiendo su versión
  assert.strictEqual(gate({ delegated_signing: 'refresh-after-main' }, ORG.GUARD_SINCE), null);
  assert.strictEqual(gate({ delegated_signing: 'off' }, ORG.GUARD_SINCE), null);
  // con la capa en esa versión, pasa
  assert.strictEqual(gate({ delegated_signing: ['refresh-after-main'] }, ORG.DELEGATED_LIST_SINCE), null);
});

// T48 OrgConfig_DelegatedListSince_EsLaEtiquetaReal @story-8.116 @ac-50
// 🔴 Falla con: la versión imposible de antes, o una etiqueta anterior a la que trae el lector de la lista.
test('8.116 T48 OrgConfig_DelegatedListSince_EsLaEtiquetaReal', () => {
  const gate = (version) => ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(version)), versionImagen: '2026.10.15.48', doc: { ...PERFIL_TYCON, approvals: { delegated_signing: ['control-change'] } } });
  assert.strictEqual(ORG.DELEGATED_LIST_SINCE, '2026.10.24.14');
  assert.strictEqual(gate('2026.10.24.14'), null);
  const anterior = gate('2026.10.24.13');
  assert.match(String(anterior), /todavía no se puede proponer/);
  assert.ok(String(anterior).includes('>= 2026.10.24.14'), anterior);
});

// T6 OrgConfig_OwnerOnlyPideSuVersion @story-8.139 @ac-6
// 🔴 Falla con: la lista de lo sólo del dueño, o un id nuevo en la de lo delegado, propuestos a una capa cuyo lector los
// leería como un valor roto.
test('8.139 T6 OrgConfig_OwnerOnlyPideSuVersion', () => {
  const gate = (approvals, version) => ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(version)), versionImagen: '2026.10.15.48', doc: { ...PERFIL_TYCON, approvals } });
  // la etiqueta real del merge que trajo el lector de las dos listas (`git tag --contains` del merge da ésta primero)
  assert.strictEqual(ORG.OWNER_ONLY_SINCE, '2026.10.27.7');
  assert.ok(ORG.versionAtLeast(ORG.OWNER_ONLY_SINCE, ORG.DELEGATED_LIST_SINCE) && ORG.OWNER_ONLY_SINCE !== ORG.DELEGATED_LIST_SINCE, 'es posterior a la de la lista');
  assert.match(String(gate({ owner_only: ['control-change'] }, '2026.10.27.6')), /todavía no se puede proponer/, 'la etiqueta de antes no alcanza');
  for (const approvals of [{ owner_only: ['control-change'] }, { delegated_signing: ['escape:trust-ran'] }, { delegated_signing: 'escape:force-manual' },
    { delegated_signing: ['plan-approval', 'escape:trust-ran'] }]) {
    const bajo = gate(approvals, ORG.DELEGATED_LIST_SINCE);
    assert.match(String(bajo), /todavía no se puede proponer/, JSON.stringify(approvals));
    assert.ok(String(bajo).includes(`>= ${ORG.OWNER_ONLY_SINCE}`), bajo);
    assert.strictEqual(gate(approvals, ORG.OWNER_ONLY_SINCE), null, `con la capa al día pasa: ${JSON.stringify(approvals)}`);
  }
  // lo que ya lee el lector de la lista sigue pidiendo sólo su versión
  assert.strictEqual(gate({ delegated_signing: ['plan-approval', 'escape-phrases'] }, ORG.DELEGATED_LIST_SINCE), null);
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const lengua of ['es', 'en']) {
    const t = textos.t(lengua, 'org.capaSinSoloDelDueno');
    assert.ok(t && t !== 'org.capaSinSoloDelDueno', `el mensaje existe en ${lengua}`);
  }
});

test('8.88 T53 · Site_Texts_EsAndEn @story-8.88 @ac-30', () => {
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const claves = ['pantalla.frenoProduccionTitulo', 'pantalla.frenoProduccion', 'pantalla.frenoProduccionPassword', 'pantalla.frenoProduccionAuto',
    'pantalla.frenoProduccionPasswordCosto', 'pantalla.frenoProduccionAutoCosto', 'pantalla.firmaDelegadaAviso', 'pantalla.firmaDelegadaCosto', 'pantalla.firmaDelegadaSinSesion'];
  for (const k of claves) {
    const es = textos.t('es', k); const en = textos.t('en', k);
    assert.ok(es && en && es !== k && en !== k, `${k} existe en las dos lenguas`);
    assert.notStrictEqual(es, en, `${k} está traducida`);
  }
  assert.match(textos.t('en', 'pantalla.firmaDelegadaAviso'), /approved by a person, with a click \(in Codex, at their terminal\)/);
});

test('8.88 T54 · Guide_OrganizationSite_DescribesBothOptions @story-8.88 @ac-30', () => {
  const es = fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.md'), 'utf8');
  const en = fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.en.md'), 'utf8');
  for (const [guia, frases] of [[es, ['Cómo se actualiza el freno de producción', 'guard.update', 'approvals.delegated_signing', 'Aflojar un control siempre lo aprueba una persona', 'de fábrica']],
    [en, ['How the production guard updates', 'guard.update', 'approvals.delegated_signing', 'Loosening a control is always approved by a person', 'default']]]) {
    for (const f of frases) assert.ok(guia.includes(f), `la guía dice «${f}»`);
  }
  assert.match(es, /un freno publicado más flojo llega/);
  assert.match(en, /a looser published guard arrives/);
});

test('8.63 Perfil_ApprovalsPideSuVersion @story-8.63 @ac-12 — con approvals en el perfil, la capa tiene que pedir la versión que la lee', () => {
  const CON = { ...PERFIL_TYCON, approvals: { relay_session: 'coordinadora' } };
  const viejo = JSON.stringify(capa(ORG.RESPONSE_SINCE));
  assert.ok(ORG.versionAtLeast(ORG.APPROVALS_SINCE, ORG.STACK_SINCE) && ORG.APPROVALS_SINCE !== ORG.STACK_SINCE);
  const bajo = ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: '2026.10.15.48', doc: CON });
  assert.match(bajo, /todavía no se puede proponer/); assert.match(bajo, /approvals/); assert.ok(bajo.includes(`>= ${ORG.APPROVALS_SINCE}`), bajo);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: JSON.stringify(capa(ORG.APPROVALS_SINCE)), versionImagen: '2026.10.15.48', doc: CON }), null);
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: '2026.10.15.48', doc: PERFIL_TYCON }), null, 'sin approvals, cualquier versión lee el perfil');
  // con el archivo actual, sólo frena si el pedido cambia approvals
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: viejo, versionImagen: '2026.10.15.48', doc: { ...CON, ado: { org: 'https://dev.azure.com/otra' } }, actual: CON }), null);
});

test('T1 OrgConfig_IntegrationsSection_EditsCodegraph @story-8.75 @ac-1 — CodeGraph se edita desde Integraciones, validado por el lector', () => {
  assert.ok(ORG.seccionPorId('integraciones').rutas.includes('integrations.codegraph'));
  const r = ORG.revisar({ seccion: 'integraciones', texto: ORG.formatJson(PERFIL_TYCON), borrador: { integrations: { codegraph: 'sí' } }, lectores: { 'harness-config': TC } });
  assert.deepStrictEqual(r.problems.map((p) => p.path), ['integrations.codegraph']);
});

test('T2 OrgConfig_TelegramText_PerMachine @story-8.75 @ac-2 — el texto dice que Telegram es de cada máquina, sin nombrar CodeGraph', () => {
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const es = t('es', 'pantalla.telegramSeConfigura');
  assert.match(es, /Telegram/);
  assert.doesNotMatch(es, /CodeGraph/);
  assert.match(ORG.pantalla(), /pantalla\.telegramSeConfigura/);
});

// ── los pedidos de vulnerabilidades ────────────────────────────────────────────────────────────────────────────────
// T16 y T17, los criterios de la sección; T16b y T17b, los casos de borde (comentarios con «_»,
// nombres con «key» dentro de una palabra, Severity que fija el pedido y el nombre repetido en el editor)

const WI_RIESGO = { type: 'Riesgo', fixed_fields: { 'Custom.Categoria': 'Seguridad', 'Custom.Probabilidad': 3 }, by_severity: { critical: { 'Custom.Impacto': 5 }, high: { 'Custom.Impacto': 4 }, moderate: { 'Custom.Impacto': 3 }, low: { 'Custom.Impacto': 2 } } };

test('T16 Config_SeccionPedidosMuestraTipoCamposYTabla_EsEn @story-4.9 @ac-10 — la sección muestra el tipo, los campos fijos y una fila por gravedad, en castellano y en inglés', async () => {
  // 🔴 rojo: la sección no existe, va en otra pestaña, le falta el tipo, un campo fijo o una gravedad, o no tiene su texto en inglés.
  const s = ORG.seccionPorId('pedidos');
  assert.ok(s, 'hay una sección de los pedidos de vulnerabilidades');
  // la sección es la de todos los pedidos de la noche: «Pedidos de trabajo» (T71)
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.claves, s.idCorto, s.necesita], ['Pedidos de trabajo', 'operations.json', 'operaciones', 'operations-config.js', ['work_items'], 'operations', ['work_items']]);
  assert.strictEqual(ORG.lectorSabe(OPS, s), true, 'el lector de hoy conoce la clave');
  assert.strictEqual(ORG.lectorSabe({ ...OPS, KEYS: OPS.KEYS.filter((k) => k !== 'work_items') }, s), false, 'uno anterior deja la sección en «todavía no sabe leer»');
  assert.match(pantallaEnCastellano(), /\['repos', 'Repos', \['repos', 'despliegues', 'paridad', 'tecnologia', 'pedidos'\]/);
  for (const idioma of ['es', 'en']) {
    const sec = SEC('pedidos', { borrador: { work_items: WI_RIESGO } });
    const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), sec], idioma, hash: '#seccion-pedidos' });
    assert.strictEqual((r.panelDe('seccion-pedidos') || { attrs: {} }).attrs.id, 'pestana-repos', `${idioma}: en «Repos»`);
    const caja = r.creados.filter((n) => n.attrs.id === 'seccion-pedidos').pop();
    const nodos = []; const walk = (x) => { nodos.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
    const rutas = nodos.filter((n) => n.tag === 'input').map((n) => n.attrs['data-path']);
    for (const p of ['work_items.type', 'work_items.fixed_fields.Custom.Categoria', 'work_items.fixed_fields.Custom.Probabilidad']) assert.ok(rutas.includes(p), `${idioma}: el campo ${p}`);
    for (const g of OPS.SEVERITIES) assert.ok(rutas.includes(`work_items.by_severity.${g}.Custom.Impacto`), `${idioma}: la fila de ${g}`);
    const texto = nodos.map((n) => n.textContent || '').join(' | ');
    assert.match(texto, idioma === 'es' ? /Tareas/ : /Work items/);
    assert.match(texto, idioma === 'es' ? /Crítica/ : /Critical/, `${idioma}: la gravedad dicha en el idioma`);
  }
  // el editor cambia el borrador con la forma del lector: renombrar una fila la mueve en las cuatro gravedades, un número va como número
  const sec = SEC('pedidos', { borrador: { work_items: JSON.parse(JSON.stringify(WI_RIESGO)) } });
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), sec], hash: '#seccion-pedidos' });
  const ultimo = (pred) => { const caja = r.creados.filter((n) => n.attrs.id === 'seccion-pedidos').pop(); const out = []; const walk = (x) => { if (pred(x)) out.push(x); (x.hijos || []).forEach(walk); }; walk(caja); return out.pop(); };
  ultimo((n) => n.tag === 'input' && n.attrs['data-path'] === 'work_items.by_severity.high.Custom.Impacto').on.input({ target: { value: '5' } });
  ultimo((n) => n.tag === 'input' && n.attrs['data-path'] === 'work_items.campos.Custom.Impacto').on.input({ target: { value: 'Custom.Area' } });
  ultimo((n) => n.tag === 'button' && n.textContent === 'Revisar cambios').on.click();
  for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x));
  const enviado = r.llamadas.filter((l) => /revisar/.test(l.ruta)).pop().cuerpo.borrador.work_items;
  assert.deepStrictEqual(enviado.fixed_fields, { 'Custom.Categoria': 'Seguridad', 'Custom.Probabilidad': 3 });
  assert.deepStrictEqual(enviado.by_severity, { critical: { 'Custom.Area': 5 }, high: { 'Custom.Area': 5 }, moderate: { 'Custom.Area': 3 }, low: { 'Custom.Area': 2 } });
});

test('T17 Config_CambioInvalidoMuestraElProblemaDelLector @story-4.9 @ac-11 — un cambio inválido da el problema del lector y no se propone; uno válido cambia sólo work_items', async () => {
  // 🔴 rojo: un campo que fija el pedido, un valor con «@» o una gravedad inventada pasan; el problema no se ve junto a su
  // campo; o un cambio válido toca otra parte de operations.json.
  const base = opsBase({ owners: { default: LEAD, by_project: { 'acme/Pagos': 'pagos@acme.example' } } });
  const rev = (work_items) => ORG.revisar({ seccion: 'pedidos', texto: ORG.formatJson(base), borrador: { work_items }, lectores: { 'operations-config.js': OPS } });
  for (const [wi, ruta] of [
    [{ fixed_fields: { 'System.Tags': 'x' } }, 'work_items.fixed_fields.System.Tags'],
    [{ fixed_fields: { 'Custom.Categoria': '@/etc/passwd' } }, 'work_items.fixed_fields.Custom.Categoria'],
    [{ by_severity: { urgente: { 'Custom.Impacto': 5 } } }, 'work_items.by_severity.urgente'],
    [{ type: 'Riesgo; rm' }, 'work_items.type'],
  ]) {
    const malo = rev(wi);
    assert.strictEqual(malo.ok, false, JSON.stringify(wi));
    assert.ok(malo.problems.some((p) => p.path === ruta), `${JSON.stringify(wi)} → ${ruta}: ${JSON.stringify(malo.problems)}`);
  }
  const bien = rev(WI_RIESGO);
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.strictEqual(bien.texto, ORG.formatJson({ ...base, work_items: WI_RIESGO }), 'sólo work_items cambia');
  // la pantalla dibuja el problema junto a su campo y no ofrece proponer
  const problems = [{ path: 'work_items.fixed_fields.System.Tags', message: 'lo fija el pedido (su identidad, su asignación o su texto): la configuración no lo pisa' }];
  const p = await pantallaFalsa([SEC('pedidos', { borrador: { work_items: { fixed_fields: { 'System.Tags': 'x' } } }, problems })]);
  assert.strictEqual(p.error, null);
  assert.ok(p.textoDe('pedidos').includes(problems[0].message), 'el problema del lector se ve en la sección');
  const campoMalo = p.todo(p.sec('pedidos')).find((n) => n.tag === 'input' && n.attrs['data-path'] === 'work_items.fixed_fields.System.Tags');
  assert.strictEqual(campoMalo.attrs.class, 'bad', 'marcado en su campo');
  // en el sitio: la sección llega cargada desde operations.json, con la configuración como borrador
  const ops = clon({ 'operations.json': { ...base, work_items: WI_RIESGO } });
  await conPestana({ fuentes: fuentesCon({ ops }) }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD); const tok = await token(lead);
    const s = (await h.pedir('/api/config', { cookie: lead })).json.secciones.find((x) => x.id === 'pedidos');
    assert.strictEqual(s.estado, 'cargado');
    assert.deepStrictEqual(s.borrador.work_items, WI_RIESGO);
    // el camino de pedido de siempre: lo inválido no pasa de «Revisar»; lo válido llega a «Proponer», que sin la
    // identidad de escritura del repo de operaciones se frena recién ahí
    const malo = (await escribir('/api/config/revisar', lead, tok, { seccion: 'pedidos', borrador: { work_items: { fixed_fields: { 'System.Tags': 'x' } } } })).json;
    assert.strictEqual(malo.ok, false);
    assert.ok(malo.problems.some((p) => p.path === 'work_items.fixed_fields.System.Tags'));
    const nuevo = { work_items: { ...WI_RIESGO, type: 'Bug' } };
    const ok = (await escribir('/api/config/revisar', lead, tok, { seccion: 'pedidos', borrador: nuevo })).json;
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
    assert.deepStrictEqual(JSON.parse(ok.texto), { ...base, ...nuevo }, 'el resto de operations.json igual');
    const pr = (await escribir('/api/config/proponer', lead, tok, { seccion: 'pedidos', texto: ok.texto, oid: s.oid })).json;
    assert.match(pr.message, /sin identidad de escritura/);
  });
});

test('T17b Lector_WorkItems_ComentariosSecretosYGravedad @story-4.9 @ac-11 (pase adversarial) — un «_comentario» no es un campo, «Custom.Keyword» no es un secreto y Severity lo fija el pedido', () => {
  // 🔴 rojo: un comentario con un solo «_» invalida el archivo; un campo propio con «key» dentro de una palabra se toma
  // por secreto; o Severity se acepta y la noche lo pisa sin avisar.
  const doc = (work_items) => ({ version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, work_items });
  const probs = (wi) => OPS.parse(JSON.stringify(doc(wi))).problems.filter((p) => String(p.path).startsWith('work_items'));
  assert.deepStrictEqual(probs({ type: 'Bug', _comment: 'x', fixed_fields: { _comment: 'nota', 'Custom.A': 'v' }, by_severity: { _note: 'n', high: { _comment: 'y', 'Custom.B': 2 } } }), [], 'los comentarios con «_» se aceptan en las tres partes');
  assert.deepStrictEqual(probs({ fixed_fields: { 'Custom.Keyword': 'x', 'Custom.Monkey': 'y', 'Custom.Passage': 'z' } }), [], 'una palabra que contiene «key» o «sas» no es un secreto');
  for (const k of ['Custom.ApiKey', 'Custom.api_token', 'Custom.Secret', 'Custom.Password', 'Custom.apikey', 'Custom.authtoken', 'Custom.clientsecret', 'Custom.Pat']) assert.match((probs({ fixed_fields: { [k]: 'x' } })[0] || {}).message || '', /forma de secreto/, k);
  assert.match((probs({ fixed_fields: { 'Microsoft.VSTS.Common.Severity': '1 - Critical' } })[0] || {}).message || '', /lo fija el pedido/);
  assert.strictEqual(OPS.workItemFieldOk('Microsoft.VSTS.Common.Severity', '1 - Critical'), false, 'tampoco viaja al armar el pedido');
  assert.strictEqual(OPS.workItemFieldOk('_comment', 'nota'), false, 'un comentario no viaja');
  assert.strictEqual(OPS.workItemFieldOk('Custom.Keyword', 'x'), true);
});

test('T16b Editor_Pedidos_NombreRepetidoYVaciar @story-4.9 @ac-10 (pase adversarial) — renombrar una fila a un campo que ya está no lo pisa; vaciar todo saca work_items', async () => {
  // 🔴 rojo: al tipear el nombre de otra fila se pierde su valor sin aviso, renombrar no mueve el campo en todas las
  // gravedades, o vaciar deja «{}» en el archivo.
  const sec = SEC('pedidos', { borrador: { work_items: { fixed_fields: { 'Custom.A': 'uno' }, by_severity: { high: { 'Custom.B': 'dos', 'Custom.C': 'tres' }, low: { 'Custom.C': 'cuatro' } } } } });
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), sec], hash: '#seccion-pedidos' });
  const caja = () => r.creados.filter((n) => n.attrs.id === 'seccion-pedidos').pop();
  const todos = () => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(caja()); return out; };
  const esperar = async () => { for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x)); };
  const revisado = async () => { todos().filter((n) => n.tag === 'button' && n.textContent === 'Revisar cambios').pop().on.click(); await esperar(); return r.llamadas.filter((l) => /revisar/.test(l.ruta)).pop().cuerpo.borrador; };
  const nombreB = todos().find((n) => n.tag === 'input' && n.attrs['data-path'] === 'work_items.campos.Custom.B');
  nombreB.on.input({ target: { value: 'Custom.C' } });
  const aviso = todos().find((n) => n.attrs['data-path'] === 'work_items.campos.Custom.B.repetido');
  assert.match(aviso.textContent, /ya está en la lista/);
  assert.deepStrictEqual((await revisado()).work_items.by_severity, { high: { 'Custom.B': 'dos', 'Custom.C': 'tres' }, low: { 'Custom.C': 'cuatro' } }, 'ninguno se perdió');
  todos().find((n) => n.tag === 'input' && n.attrs['data-path'] === 'work_items.campos.Custom.C').on.input({ target: { value: 'Custom.D' } });
  const movido = (await revisado()).work_items.by_severity;
  assert.deepStrictEqual(movido, { high: { 'Custom.B': 'dos', 'Custom.D': 'tres' }, low: { 'Custom.D': 'cuatro' } }, 'la fila se renombra en las dos gravedades');
  assert.deepStrictEqual(Object.keys(movido.high), ['Custom.B', 'Custom.D'], 'en el mismo lugar');
  // quitar el campo fijo y las dos filas saca las partes y la clave entera
  for (let i = 0; i < 3; i++) { todos().filter((n) => n.tag === 'button' && n.attrs.title === 'Quitar')[0].on.click(); await esperar(); }
  assert.strictEqual((await revisado()).work_items, undefined, 'sin nada, sin work_items: cada proyecto con su elemento de backlog');
});

// ── la tabla de los pedidos: una fila por campo, una columna por gravedad, los valores para elegir ──
// el nombre para personas, los valores sin su símbolo de adelante, la caída sin las listas y quitar que se puede
// deshacer antes de guardar
const CAMPOS_RIESGO = [
  { referencia: 'Custom.Categoria', nombre: 'Categoría', valores: ['Calidad', 'Seguridad'] },
  { referencia: 'Custom.Probabilidad', nombre: 'Probabilidad', valores: ['1', '2', '3', '4', '5'] },
  { referencia: 'Custom.Impacto', nombre: 'Impacto', valores: ['1', '2', '3', '4', '5'] },
  { referencia: 'Custom.PrioridadDelRiesgo', nombre: 'Prioridad del riesgo', valores: ['🔴 Crítico (21-25)', '🟠 Alto (15-20)', '🟡 Medio (8-14)', '🟢 Bajo (1-7)'] },
  { referencia: 'Custom.Disparador', nombre: 'Disparador', valores: [] },
];
const WI_TABLA = { type: 'Riesgo', fixed_fields: { 'Custom.Categoria': 'Seguridad', 'Custom.Probabilidad': 3 }, by_severity: { critical: { 'Custom.Impacto': 5, 'Custom.PrioridadDelRiesgo': '🟠 Alto (15-20)' }, high: { 'Custom.Impacto': 4, 'Custom.PrioridadDelRiesgo': '🟡 Medio (8-14)' }, moderate: { 'Custom.Impacto': 3 }, low: { 'Custom.Impacto': 2, 'Custom.Disparador': 'una dependencia' } } };
const LISTAS_RIESGO = { '/api/config/tipos-de-pedido': () => ({ ok: true, tipos: ['Bug', 'Riesgo'] }), '/api/config/campos-de-pedido': () => ({ ok: true, proyecto: 'Ventas', campos: CAMPOS_RIESGO }) };
const GRAVEDADES_4 = ['critical', 'high', 'moderate', 'low'];
/** La sección de los pedidos sobre la pantalla de mentira, con las listas que contesta el sitio. */
async function tablaDePedidos(work_items, respuestas = LISTAS_RIESGO, idioma = 'es') {
  const p = await pantallaFalsa([SEC('pedidos', { titulo: 'Pedidos de vulnerabilidades', borrador: { work_items: JSON.parse(JSON.stringify(work_items)) } })], respuestas, idioma);
  const esperar = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  await esperar();
  const nodos = () => p.todo(p.sec('pedidos'));
  const en = (ruta) => nodos().filter((n) => n.attrs['data-path'] === ruta).pop();
  const boton = (etiqueta) => nodos().find((n) => n.tag === 'button' && n.attrs['aria-label'] === etiqueta);
  const opcionesDe = (n) => n.hijos.filter((o) => o.tag === 'option').map((o) => [o.attrs.value, o.textContent, o.attrs.selected === 'selected']);
  const revisado = async () => { await p.click('Revisar cambios', 'pedidos'); return p.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop().cuerpo.borrador.work_items; };
  return { ...p, esperar, nodos, en, boton, opcionesDe, revisado };
}

test('T16d Tabla_UnaFilaPorCampo_DesplegablesConElGuardado @story-4.9 @ac-10 — con la lista, una fila por campo de las cuatro gravedades, y cada celda elige entre los valores del campo', async () => {
  // 🔴 rojo: vuelve la lista «Campo / Valor» por gravedad, una fila se repite o falta, la celda no es un desplegable o no
  // trae elegido lo guardado, o el campo se ve sólo con su nombre técnico.
  const t = await tablaDePedidos(WI_TABLA);
  assert.strictEqual(t.error, null);
  assert.deepStrictEqual(t.nodos().filter((n) => n.attrs['data-fila']).map((n) => n.attrs['data-fila']), ['Custom.Impacto', 'Custom.PrioridadDelRiesgo', 'Custom.Disparador'], 'una fila por campo, en el orden en que aparecen');
  for (const [g, v] of [['critical', '5'], ['high', '4'], ['moderate', '3'], ['low', '2']]) {
    const celda = t.en(`work_items.by_severity.${g}.Custom.Impacto`);
    assert.strictEqual(celda.tag, 'select', `${g}: un desplegable`);
    assert.deepStrictEqual(t.opcionesDe(celda).map((o) => o[0]), ['', '1', '2', '3', '4', '5'], `${g}: los valores del campo, y vacío para dejarla sin valor`);
    assert.deepStrictEqual(t.opcionesDe(celda).filter((o) => o[2]).map((o) => o[0]), [v], `${g}: elegido lo guardado`);
  }
  const texto = t.textoDe('pedidos');
  assert.match(texto, /Impacto \| Custom\.Impacto/, 'el nombre para personas y la referencia, en la celda del campo');
  assert.match(texto, /Campo \| Crítica \| Alta \| Media \| Baja/, 'las columnas de la tabla');
  assert.match(texto, /proyecto Ventas/, 'de dónde salen los valores');
  const tipo = t.en('work_items.type');
  assert.strictEqual(tipo.tag, 'select', 'el tipo se elige');
  assert.deepStrictEqual(t.opcionesDe(tipo).filter((o) => o[2]).map((o) => o[0]), ['Riesgo']);
  const fijo = t.en('work_items.fixed_fields.Custom.Categoria');
  assert.strictEqual(fijo.tag, 'select', 'un campo fijo con valores también se elige');
  assert.deepStrictEqual(t.opcionesDe(fijo).filter((o) => o[2]).map((o) => o[0]), ['Seguridad']);
  assert.match(texto, /Categoría \| · igual en todas las gravedades/, 'el campo fijo con su nombre para personas');
  // «+ campo»: los campos del tipo que todavía no están en la tabla
  const nuevo = t.en('work_items.campos.nuevo');
  assert.deepStrictEqual(t.opcionesDe(nuevo).map((o) => o[0]), ['', 'Custom.Categoria', 'Custom.Probabilidad']);
  assert.strictEqual(t.opcionesDe(nuevo)[0][1], 'Elegí un campo del tipo Riesgo…');
  t.en('work_items.by_severity.high.Custom.Impacto').on.change({ target: { value: '5' } });
  assert.deepStrictEqual((await t.revisado()).by_severity.high, { 'Custom.Impacto': 5, 'Custom.PrioridadDelRiesgo': '🟡 Medio (8-14)' }, 'un número va como número');
});

test('T16e Tabla_EtiquetaSinCirculo_ValorExacto @story-4.9 @ac-10 — la opción se lee sin el símbolo de adelante y guarda el valor exacto, con el símbolo', async () => {
  // 🔴 rojo: el desplegable muestra el círculo de color, o guarda el valor limpio que la plataforma no acepta.
  const t = await tablaDePedidos(WI_TABLA);
  const celda = t.en('work_items.by_severity.critical.Custom.PrioridadDelRiesgo');
  assert.deepStrictEqual(t.opcionesDe(celda), [['', '—', false], ['🔴 Crítico (21-25)', 'Crítico (21-25)', false], ['🟠 Alto (15-20)', 'Alto (15-20)', true], ['🟡 Medio (8-14)', 'Medio (8-14)', false], ['🟢 Bajo (1-7)', 'Bajo (1-7)', false]]);
  assert.deepStrictEqual(t.opcionesDe(t.en('work_items.by_severity.low.Custom.Impacto')).map((o) => o[1]), ['—', '1', '2', '3', '4', '5'], 'un valor sin símbolo se lee igual');
  celda.on.change({ target: { value: '🔴 Crítico (21-25)' } });
  assert.strictEqual((await t.revisado()).by_severity.critical['Custom.PrioridadDelRiesgo'], '🔴 Crítico (21-25)', 'se guarda con el círculo');
  // un valor que es sólo un símbolo no queda sin etiqueta
  const solo = await tablaDePedidos({ type: 'Riesgo', by_severity: { high: { 'Custom.Marca': '★' } } }, { ...LISTAS_RIESGO, '/api/config/campos-de-pedido': () => ({ ok: true, proyecto: 'Ventas', campos: [{ referencia: 'Custom.Marca', nombre: 'Marca', valores: ['★', '☆'] }] }) });
  assert.deepStrictEqual(solo.opcionesDe(solo.en('work_items.by_severity.high.Custom.Marca')).map((o) => o[1]), ['—', '★', '☆']);
});

test('T16f Tabla_QuitarYAgregarFila_EnLasCuatroGravedades @story-4.9 @ac-10 — la ✕ saca el campo de las cuatro gravedades; «+ campo» lo agrega en las cuatro sin proponer un valor vacío', async () => {
  // 🔴 rojo: la ✕ es una barra a lo ancho o deja el campo en alguna gravedad, «+ campo» lo agrega en una sola, o un
  // valor vacío pasa el revisar.
  const t = await tablaDePedidos(WI_TABLA);
  const x = t.boton('Quitar Prioridad del riesgo');
  assert.ok(x, 'la ✕ de la fila, con el nombre del campo');
  assert.strictEqual(x.attrs.class, 'quitar-fila', 'la ✕ chica, no una barra');
  x.on.click({}); await t.esperar();
  let enviado = await t.revisado();
  for (const g of GRAVEDADES_4) assert.ok(!Object.prototype.hasOwnProperty.call(enviado.by_severity[g] || {}, 'Custom.PrioridadDelRiesgo'), `${g}: sin el campo`);
  assert.deepStrictEqual(enviado.by_severity.critical, { 'Custom.Impacto': 5 }, 'lo demás queda');
  t.en('work_items.campos.nuevo').on.change({ target: { value: 'Custom.Probabilidad' } }); await t.esperar();
  for (const g of GRAVEDADES_4) {
    const celda = t.en(`work_items.by_severity.${g}.Custom.Probabilidad`);
    assert.strictEqual(celda && celda.tag, 'select', `${g}: la celda nueva`);
    assert.deepStrictEqual(t.opcionesDe(celda)[0], ['', '—', true], `${g}: sin elegir todavía`);
  }
  enviado = await t.revisado();
  for (const g of GRAVEDADES_4) assert.strictEqual(enviado.by_severity[g]['Custom.Probabilidad'], '', `${g}: el campo nuevo`);
  const problemas = OPS.parse(JSON.stringify({ version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, work_items: enviado })).problems.map((p) => p.path);
  for (const g of GRAVEDADES_4) assert.ok(problemas.includes(`work_items.by_severity.${g}.Custom.Probabilidad`), `${g}: vacío no pasa el lector, así que no se propone`);
});

test('T16g Tabla_CampoSinValores_CampoDeTexto @story-4.9 @ac-10 — un campo sin valores permitidos se escribe en la celda', async () => {
  // 🔴 rojo: un campo sin valores fijos sale como desplegable vacío, o lo escrito no llega al borrador.
  const t = await tablaDePedidos(WI_TABLA);
  for (const g of GRAVEDADES_4) assert.strictEqual(t.en(`work_items.by_severity.${g}.Custom.Disparador`).tag, 'input', `${g}: se escribe`);
  assert.strictEqual(t.en('work_items.by_severity.low.Custom.Disparador').attrs.value, 'una dependencia');
  t.en('work_items.by_severity.critical.Custom.Disparador').on.input({ target: { value: 'un paquete' } });
  const enviado = await t.revisado();
  assert.strictEqual(enviado.by_severity.critical['Custom.Disparador'], 'un paquete');
  assert.strictEqual(enviado.by_severity.low['Custom.Disparador'], 'una dependencia');
  assert.match(t.textoDe('pedidos'), /Un dato sin valores fijos se escribe/);
});

test('T16h Tabla_SinLista_TextoAvisoYGuardadoIntacto @story-4.9 @ac-10 — sin las listas, campos de texto, el aviso con el motivo y lo guardado sin cambios', async () => {
  // 🔴 rojo: sin permiso desaparecen los campos o la tabla, no dice por qué, o revisar sin tocar nada cambia lo guardado.
  const sinPermiso = { ok: false, codigo: 'sin_permiso', message: 'el sitio no puede leer los tipos de tarea: falta su permiso de lectura de tareas (work items)' };
  const t = await tablaDePedidos(WI_TABLA, { '/api/config/tipos-de-pedido': () => sinPermiso });
  assert.strictEqual(t.error, null);
  assert.ok(!t.nodos().some((n) => n.tag === 'select' || n.tag === 'datalist'), 'sin listas, todo se escribe');
  assert.strictEqual(t.en('work_items.type').attrs.value, 'Riesgo');
  assert.strictEqual(t.en('work_items.fixed_fields.Custom.Categoria').attrs.value, 'Seguridad');
  assert.strictEqual(t.en('work_items.campos.Custom.Impacto').attrs.value, 'Custom.Impacto', 'la celda del campo es su referencia, para escribir');
  for (const g of GRAVEDADES_4) assert.strictEqual(t.en(`work_items.by_severity.${g}.Custom.Impacto`).tag, 'input');
  const aviso = t.nodos().find((n) => n.attrs.class === 'aviso-listas');
  assert.ok(aviso, 'el aviso de arriba');
  assert.match(t.textoDe('pedidos'), /Sin las listas de la plataforma: el sitio no puede leer los tipos de tarea: falta su permiso de lectura de tareas \(work items\)\. Podés escribir los nombres y los valores; se validan al revisar\./);
  assert.ok(t.nodos().some((n) => n.tag === 'button' && n.textContent === '+ campo'), '«+ campo» también sin lista');
  assert.deepStrictEqual(await t.revisado(), WI_TABLA, 'lo guardado, intacto');
});

test('T16i Quitar_SeDeshace_AntesDeGuardar @story-4.9 @ac-10 — quitar un campo fijo o una fila avisa y se deshace, con su valor', async () => {
  // 🔴 rojo: la ✕ borra sin aviso, o «Deshacer» no devuelve el campo con sus valores.
  const t = await tablaDePedidos(WI_TABLA);
  const x = t.boton('Quitar Categoría');
  assert.ok(x, 'el campo fijo también tiene su ✕');
  x.on.click({}); await t.esperar();
  assert.ok(!t.en('work_items.fixed_fields.Custom.Categoria'), 'ya no está');
  assert.match(t.textoDe('pedidos'), /Quitaste Categoría\./, 'lo dice');
  await t.click('Deshacer', 'pedidos');
  assert.ok(t.en('work_items.fixed_fields.Custom.Categoria'), 'volvió');
  assert.doesNotMatch(t.textoDe('pedidos'), /Quitaste/);
  assert.deepStrictEqual((await t.revisado()).fixed_fields, WI_TABLA.fixed_fields, 'con su valor');
  t.boton('Quitar Impacto').on.click({}); await t.esperar();
  assert.match(t.textoDe('pedidos'), /Quitaste Impacto\./);
  await t.click('Deshacer', 'pedidos');
  assert.deepStrictEqual((await t.revisado()).by_severity, WI_TABLA.by_severity, 'la fila vuelve con sus cuatro valores');
});

// los bordes de la tabla: signos en las etiquetas, valores que parecen números, el orden al deshacer, los campos que
// fija el pedido y la celda vacía
const conCampos = (campos) => ({ ...LISTAS_RIESGO, '/api/config/campos-de-pedido': () => ({ ok: true, proyecto: 'Ventas', campos }) });

test('T16j Tabla_EtiquetaSinElSimboloSolo_SinChoques @story-4.9 @ac-10 (pase adversarial) — sólo se limpia el símbolo de adelante, y dos valores que se leerían igual se muestran enteros', async () => {
  // 🔴 rojo: «-1» se lee «1» (y se confunde con el 1), «(ninguno)» pierde su paréntesis, o dos valores distintos quedan
  // con la misma etiqueta.
  const t = await tablaDePedidos({ type: 'Riesgo', by_severity: { high: { 'Custom.Delta': '-1', 'Custom.Nivel': '🔴 Alto' } } }, conCampos([
    { referencia: 'Custom.Delta', nombre: 'Delta', valores: ['-1', '0', '1', '(ninguno)', '¿Sí?'] },
    { referencia: 'Custom.Nivel', nombre: 'Nivel', valores: ['🔴 Alto', '🟠 Alto', '🟢 Bajo'] },
  ]));
  const etiquetas = (ruta) => t.opcionesDe(t.en(ruta)).filter((o) => o[0] !== '').map((o) => o[1]);
  assert.deepStrictEqual(etiquetas('work_items.by_severity.high.Custom.Delta'), ['-1', '0', '1', '(ninguno)', '¿Sí?'], 'los signos y la puntuación quedan');
  assert.deepStrictEqual(etiquetas('work_items.by_severity.high.Custom.Nivel'), ['🔴 Alto', '🟠 Alto', 'Bajo'], 'sin el círculo se leerían igual: van enteros');
});

test('T16k Tabla_ValorElegido_SeGuardaExacto @story-4.9 @ac-10 (pase adversarial) — lo que parece número se guarda como número sólo si se escribe igual', async () => {
  // 🔴 rojo: «007» se guarda 7 o «1.10» se guarda 1.1, en el desplegable o escrito a mano.
  const t = await tablaDePedidos({ type: 'Riesgo', by_severity: { high: { 'Custom.Codigo': '1.10', 'Custom.Impacto': 4, 'Custom.Disparador': 'x' } } }, conCampos([
    { referencia: 'Custom.Codigo', nombre: 'Código', valores: ['007', '1.10', '5'] },
    { referencia: 'Custom.Impacto', nombre: 'Impacto', valores: ['1', '2', '3', '4', '5'] },
    { referencia: 'Custom.Disparador', nombre: 'Disparador', valores: [] },
  ]));
  assert.deepStrictEqual(t.opcionesDe(t.en('work_items.by_severity.high.Custom.Codigo')).filter((o) => o[2]).map((o) => o[0]), ['1.10'], 'elegido lo guardado, tal cual');
  t.en('work_items.by_severity.high.Custom.Codigo').on.change({ target: { value: '007' } });
  t.en('work_items.by_severity.high.Custom.Impacto').on.change({ target: { value: '5' } });
  t.en('work_items.by_severity.high.Custom.Disparador').on.input({ target: { value: '0012' } });
  assert.deepStrictEqual((await t.revisado()).by_severity.high, { 'Custom.Codigo': '007', 'Custom.Impacto': 5, 'Custom.Disparador': '0012' });
});

test('T16l Deshacer_DevuelveElOrden_YSeApagaConOtroCambio @story-4.9 @ac-10 (pase adversarial) — deshacer deja el borrador como estaba; otro cambio en el medio apaga el deshacer', async () => {
  // 🔴 rojo: el campo vuelve al final (el archivo cambia de orden sin que nadie lo pida), o «Deshacer» después de otro
  // cambio pisa lo nuevo sin avisar.
  const t = await tablaDePedidos(WI_TABLA);
  t.boton('Quitar Categoría').on.click({}); await t.esperar();
  await t.click('Deshacer', 'pedidos');
  let enviado = await t.revisado();
  assert.deepStrictEqual(Object.keys(enviado.fixed_fields), ['Custom.Categoria', 'Custom.Probabilidad'], 'en su lugar');
  t.boton('Quitar Impacto').on.click({}); await t.esperar();
  await t.click('Deshacer', 'pedidos');
  enviado = await t.revisado();
  assert.deepStrictEqual(Object.keys(enviado.by_severity.critical), ['Custom.Impacto', 'Custom.PrioridadDelRiesgo'], 'la fila en su lugar');
  assert.deepStrictEqual(t.nodos().filter((n) => n.attrs['data-fila']).map((n) => n.attrs['data-fila']), ['Custom.Impacto', 'Custom.PrioridadDelRiesgo', 'Custom.Disparador']);
  // quitar, cambiar otra cosa y recién ahí deshacer: el deshacer ya no está
  t.boton('Quitar Prioridad del riesgo').on.click({}); await t.esperar();
  const aviso = t.nodos().find((n) => n.attrs.class === 'deshacer');
  t.en('work_items.by_severity.high.Custom.Impacto').on.change({ target: { value: '1' } });
  assert.strictEqual(aviso.attrs.hidden, 'hidden', 'el aviso se apaga con el otro cambio');
  aviso.hijos.find((n) => n.tag === 'button').on.click({}); await t.esperar();
  enviado = await t.revisado();
  assert.strictEqual(enviado.by_severity.high['Custom.Impacto'], 1, 'el otro cambio queda');
  assert.ok(!Object.prototype.hasOwnProperty.call(enviado.by_severity.critical, 'Custom.PrioridadDelRiesgo'), 'y lo quitado no vuelve por un deshacer viejo');
});

test('T16m Agregar_NoOfreceLosCamposQueFijaElPedido @story-4.9 @ac-10 (pase adversarial) — «+ campo» y «+ campo fijo» no ofrecen lo que el lector siempre rechaza', async () => {
  // 🔴 rojo: se puede elegir el título, las etiquetas, la asignación o la gravedad, que el lector rechaza después.
  const t = await tablaDePedidos({ type: 'Riesgo' }, conCampos([...CAMPOS_RIESGO,
    { referencia: 'System.Title', nombre: 'Title', valores: [] }, { referencia: 'System.Tags', nombre: 'Tags', valores: [] },
    { referencia: 'System.AssignedTo', nombre: 'Assigned To', valores: [] }, { referencia: 'Microsoft.VSTS.Common.Severity', nombre: 'Severity', valores: ['1 - Critical'] }]));
  for (const ruta of ['work_items.campos.nuevo', 'work_items.fijos.nuevo']) {
    const ofrecidos = t.opcionesDe(t.en(ruta)).map((o) => o[0]).filter(Boolean);
    assert.deepStrictEqual(ofrecidos, CAMPOS_RIESGO.map((c) => c.referencia), `${ruta}: sólo los que se pueden configurar`);
  }
});

test('T16n Celda_SeVaciaSoloEnSuGravedad @story-4.9 @ac-10 (pase adversarial) — una celda con valor se puede vaciar, y el campo sigue en las otras gravedades', async () => {
  // 🔴 rojo: el desplegable no ofrece dejar la celda sin valor, o vaciarla saca el campo de toda la tabla.
  const t = await tablaDePedidos(WI_TABLA);
  const celda = t.en('work_items.by_severity.moderate.Custom.Impacto');
  assert.deepStrictEqual(t.opcionesDe(celda)[0], ['', '—', false], 'la opción de dejarla sin valor');
  celda.on.change({ target: { value: '' } });
  const enviado = await t.revisado();
  assert.ok(!enviado.by_severity.moderate, 'la gravedad que queda sin campos se saca');
  assert.deepStrictEqual(enviado.by_severity.critical, WI_TABLA.by_severity.critical, 'las demás, igual');
  assert.ok(t.en('work_items.by_severity.moderate.Custom.Impacto'), 'la fila sigue');
});

// ── los tipos de pedido y sus campos, leídos de la plataforma: para elegir, y sin lista se escribe ──
test('T18 Pedidos_LecturaDeTiposYCampos_ConPermisoSinPermisoYCaidas @story-4.9 @ac-10 — la misma forma con lista, sin permiso, sin red y con una respuesta ilegible', async () => {
  // 🔴 rojo: con permiso no da la lista (o trae tipos apagados o repetidos), un 401 no dice qué permiso falta, o una caída sale como lista vacía.
  const RP = require(path.join(ROOT, 'scripts', 'lib', 'repo-proposal.js'));
  const urls = [];
  const resp = (status, doc) => async (url) => { urls.push(String(url)); return new Response(typeof doc === 'string' ? doc : JSON.stringify(doc || {}), { status }); };
  const base = { org: 'acme', project: 'Ventas', token: 't', urlBase: { azure: 'http://az.example' } };
  const ok = await RP.tiposDePedido({ ...base, fetch: resp(200, { value: [{ name: 'Riesgo' }, { name: 'Bug' }, { name: 'Viejo', isDisabled: true }, { name: 'Bug' }, { nombre: 'roto' }] }) });
  assert.deepStrictEqual(ok, { ok: true, tipos: ['Bug', 'Riesgo'] });
  assert.match(urls[0], /^http:\/\/az\.example\/acme\/Ventas\/_apis\/wit\/workitemtypes\?api-version=7\.1$/);
  // los internos del proceso, que la plataforma declara en su categoría oculta, no se ofrecen
  const conOcultos = async (url) => new Response(JSON.stringify(/HiddenCategory/.test(String(url)) ? { workItemTypes: [{ name: 'Test Plan' }] } : { value: [{ name: 'Bug' }, { name: 'Test Plan' }] }), { status: 200 });
  assert.deepStrictEqual((await RP.tiposDePedido({ ...base, fetch: conOcultos })).tipos, ['Bug']);
  const sin = await RP.tiposDePedido({ ...base, fetch: resp(401) });
  assert.deepStrictEqual([sin.ok, sin.codigo], [false, 'sin_permiso']);
  assert.match(sin.message, /necesita poder leer las tareas/);
  assert.strictEqual((await RP.tiposDePedido({ ...base, token: null, fetch: resp(200) })).codigo, 'sin_permiso', 'sin credencial no pregunta');
  assert.strictEqual((await RP.tiposDePedido({ ...base, fetch: async () => { throw new Error('red'); } })).codigo, 'sin_respuesta');
  assert.strictEqual((await RP.tiposDePedido({ ...base, fetch: resp(200, 'no es json') })).codigo, 'sin_respuesta');
  assert.strictEqual((await RP.tiposDePedido({ ...base, fetch: resp(500) })).codigo, 'sin_respuesta');
  const campos = await RP.camposDelTipo({ ...base, tipo: 'Riesgo', fetch: resp(200, { value: [{ referenceName: 'Custom.Impacto', name: 'Impacto', allowedValues: [1, 2, '3'] }, { referenceName: 'System.Title', name: 'Title' }] }) });
  assert.deepStrictEqual(campos, { ok: true, campos: [{ referencia: 'Custom.Impacto', nombre: 'Impacto', valores: ['1', '2', '3'] }, { referencia: 'System.Title', nombre: 'Title', valores: [] }] });
  assert.match(urls[urls.length - 1], /\/workitemtypes\/Riesgo\/fields\?\$expand=allowedValues&api-version=7\.1$/);
  const noEsta = await RP.camposDelTipo({ ...base, tipo: 'Nada', fetch: resp(404) });
  assert.deepStrictEqual([noEsta.codigo, /no tiene el tipo de tarea Nada/.test(noEsta.message)], ['no_reconozco', true]);
  for (const tipo of ['', '..', 'a/b', 'a?b']) assert.strictEqual((await RP.camposDelTipo({ ...base, tipo, fetch: resp(200) })).codigo, 'no_reconozco', JSON.stringify(tipo));
});

test('T19 Pedidos_PantallaOfreceLasListas_YSinPermisoDejaEscribirConAviso @story-4.9 @ac-10 — los tipos, los campos y los valores para elegir; sin la lista, el campo de siempre y por qué', async () => {
  // 🔴 rojo: con la lista no hay opciones para elegir, o sin permiso el campo desaparece o no dice por qué.
  const sec = () => ({ id: 'pedidos', titulo: 'Pedidos de vulnerabilidades', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], borrador: { work_items: { type: 'Riesgo', fixed_fields: { 'Custom.Impacto': 3 } } } });
  const listas = { '/api/config/tipos-de-pedido': () => ({ ok: true, tipos: ['Bug', 'Riesgo'], sinLeer: [{ proyecto: 'Compras', message: 'x' }] }),
    '/api/config/campos-de-pedido': () => ({ ok: true, proyecto: 'Ventas', campos: [{ referencia: 'Custom.Impacto', nombre: 'Impacto', valores: ['1', '2', '3'] }, { referencia: 'System.Title', nombre: 'Title', valores: [] }] }) };
  const con = await pantallaFalsa([sec()], listas);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const nodos = con.todo(con.sec('pedidos'));
  const valores = (ruta) => (nodos.find((n) => n.tag === 'select' && n.attrs['data-path'] === ruta) || { hijos: [] }).hijos.map((o) => o.attrs.value);
  assert.deepStrictEqual(valores('work_items.type'), ['', 'Bug', 'Riesgo'], 'los tipos para elegir, y vacío para el de cada proyecto');
  assert.deepStrictEqual(valores('work_items.campos.nuevo'), ['', 'Custom.Impacto'], 'los campos del tipo elegido, sin el título, que lo fija el pedido');
  assert.deepStrictEqual(valores('work_items.fixed_fields.Custom.Impacto'), ['1', '2', '3'], 'los valores permitidos del campo');
  assert.match(con.textoDe('pedidos'), /no incluye los de Compras/);
  assert.deepStrictEqual(con.pedidos.filter((x) => x.ruta === '/api/config/campos-de-pedido').map((x) => x.cuerpo), [{ tipo: 'Riesgo' }], 'los campos, una vez por tipo');
  const sinPermiso = { ok: false, codigo: 'sin_permiso', message: 'el sitio no puede leer los tipos de tarea: falta su permiso de lectura de tareas (work items). Mientras tanto, escribí el nombre' };
  const sin = await pantallaFalsa([sec()], { '/api/config/tipos-de-pedido': () => sinPermiso });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const n2 = sin.todo(sin.sec('pedidos'));
  const t2 = n2.find((n) => n.tag === 'input' && n.attrs['data-path'] === 'work_items.type');
  assert.ok(t2 && t2.attrs.value === 'Riesgo' && !t2.attrs.list, 'el campo de siempre, con lo guardado');
  assert.ok(!n2.some((n) => n.tag === 'datalist'), 'sin listas');
  assert.match(sin.textoDe('pedidos'), /Sin las listas de la plataforma: el sitio no puede leer los tipos de tarea/);
  assert.deepStrictEqual(sin.pedidos.filter((x) => x.ruta === '/api/config/campos-de-pedido'), [], 'sin tipos no pide campos');
});

test('T20 Pedidos_ElSitioLeeDeLosProyectosDeLosProductos_ConElTokenDeSoloLectura @story-4.9 @ac-10 — junta los tipos, dice el proyecto que no pudo leer, y sin permiso cae con el motivo', async () => {
  // 🔴 rojo: no lee de los proyectos de repos.json, pide con otra credencial, o un proyecto sin permiso tumba la lista entera.
  const http = require('http');
  const vistos = [];
  const az = http.createServer((req, res) => {
    vistos.push({ url: req.url, auth: req.headers.authorization });
    const m = /^\/acme\/([^/]+)\/_apis\/wit\/workitemtypes(\/[^/?]+\/fields)?\?/.exec(req.url);
    const proyecto = m && decodeURIComponent(m[1]);
    if (proyecto === 'Compras') { res.writeHead(401); return res.end(); }
    if (!m) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(m[2] ? { value: [{ referenceName: 'Custom.Impacto', name: 'Impacto', allowedValues: ['1', '2'] }] } : { value: proyecto === 'Ventas' ? [{ name: 'Riesgo' }, { name: 'Bug' }] : proyecto === 'Soporte Tecnico' ? [{ name: 'Bug' }, { name: 'Tarea' }] : [] }));
  });
  await new Promise((r) => az.listen(0, '127.0.0.1', r));
  const baseAz = `http://127.0.0.1:${az.address().port}`;
  try {
    const repos = { azure: { org: 'acme' }, repos: [{ producto: 'V', ado: 'Ventas/front' }, { producto: 'V', ado: 'Ventas/back' }, { producto: 'S', ado: 'Soporte%20Tecnico/app' }, { producto: 'C', ado: 'Compras/app' }, { producto: 'X', ado: 'Apagado/app', activo: false }] };
    const ops = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': JSON.stringify(repos) });
    await conPestana({ fuentes: fuentesCon({ ops }), env: { SITE_PIPELINES_TOKEN: 'pip' }, opciones: { urlBase: { azure: baseAz } } }, async ({ entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      const t = (await escribir('/api/config/tipos-de-pedido', lead, tok, {})).json;
      assert.deepStrictEqual([t.ok, t.tipos], [true, ['Bug', 'Riesgo', 'Tarea']], JSON.stringify(t));
      assert.deepStrictEqual(t.sinLeer.map((x) => x.proyecto), ['Compras']);
      assert.ok(!vistos.some((v) => v.url.includes('/Apagado/')), 'un repo apagado no cuenta');
      assert.ok(vistos.every((v) => v.auth === `Basic ${Buffer.from(':pip').toString('base64')}`), 'con el token de sólo lectura');
      const c = (await escribir('/api/config/campos-de-pedido', lead, tok, { tipo: 'Riesgo' })).json;
      assert.deepStrictEqual([c.ok, c.proyecto, c.campos[0].valores], [true, 'Ventas', ['1', '2']]);
      const nada = (await escribir('/api/config/campos-de-pedido', lead, tok, { tipo: 'Inexistente' })).json;
      assert.match(nada.message, /ningún proyecto de los productos tiene el tipo de tarea Inexistente/);
    });
    vistos.length = 0;
    const soloCompras = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': JSON.stringify({ azure: { org: 'acme' }, repos: [{ producto: 'C', ado: 'Compras/app' }] }) });
    await conPestana({ fuentes: fuentesCon({ ops: soloCompras }), env: { SITE_PIPELINES_TOKEN: 'pip' }, opciones: { urlBase: { azure: baseAz } } }, async ({ entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      const t = (await escribir('/api/config/tipos-de-pedido', lead, tok, {})).json;
      assert.deepStrictEqual([t.ok, t.codigo], [false, 'sin_permiso']);
      assert.match(t.message, /necesita poder leer las tareas/);
    });
  } finally { await new Promise((r) => az.close(r)); }
});

test('T20b Pedidos_OrganizacionComoDireccion_SeLeeSuNombre @story-4.9 @ac-10 (tanda F) — repos.json guarda la organización como dirección, como la usa la noche: el sitio lee igual', async () => {
  // 🔴 rojo: con «https://dev.azure.com/acme» (la forma del archivo real) el sitio dice «falta la organización» y la
  // pantalla nunca recibe las listas: los campos se ven con su nombre técnico.
  const RP = require(path.join(ROOT, 'scripts', 'lib', 'repo-proposal.js'));
  const repos = (org) => ({ azure: { org }, repos: [{ producto: 'V', ado: 'Ventas/front' }] });
  for (const [org, nombre] of [['https://dev.azure.com/acme', 'acme'], ['https://dev.azure.com/acme/', 'acme'], ['https://acme.visualstudio.com', 'acme'], ['https://acme.visualstudio.com/', 'acme'], ['acme', 'acme']]) {
    assert.deepStrictEqual(RP.dondeLeerPedidos(repos(org)), { org: nombre, proyectos: ['Ventas'] }, org);
  }
  for (const org of ['https://dev.azure.com/', 'https://example.com/a/b', 'ftp://dev.azure.com/acme', 'no es/un nombre']) assert.strictEqual(RP.dondeLeerPedidos(repos(org)), null, `${org}: sin organización reconocible`);
  const urls = [];
  const r = await RP.tiposDePedido({ ...RP.dondeLeerPedidos(repos('https://dev.azure.com/acme')), project: 'Ventas', token: 't', urlBase: { azure: 'http://az.example' }, fetch: async (u) => { urls.push(String(u)); return new Response(JSON.stringify({ value: [{ name: 'Riesgo' }] }), { status: 200 }); } });
  assert.deepStrictEqual(r, { ok: true, tipos: ['Riesgo'] });
  assert.match(urls[0], /^http:\/\/az\.example\/acme\/Ventas\/_apis\/wit\/workitemtypes\?/);
});

test('T20c Pedidos_OrganizacionNoReconocida_LoDice @story-4.9 @ac-10 (tanda F, revisor de fallas silenciosas) — una organización mal escrita no se confunde con «no hay productos»', async () => {
  // 🔴 rojo: con azure.org mal escrita el sitio dice «no hay productos con su proyecto declarado», y quien mantiene busca
  // el error en la lista de productos en vez de en la organización.
  const RP = require(path.join(ROOT, 'scripts', 'lib', 'repo-proposal.js'));
  const repos = (org, lista = [{ producto: 'V', ado: 'Ventas/front' }]) => ({ azure: org === undefined ? undefined : { org }, repos: lista });
  assert.strictEqual(RP.porQueNoSeLeenPedidos(repos('https://dev.azure.com/')), 'organizacion');
  assert.strictEqual(RP.porQueNoSeLeenPedidos(repos(undefined)), 'organizacion');
  assert.strictEqual(RP.porQueNoSeLeenPedidos(repos('acme', [])), 'proyectos');
  assert.strictEqual(RP.porQueNoSeLeenPedidos(null), 'proyectos', 'sin repos.json, lo de siempre');
  for (const [doc, esperado] of [[repos('https://example.com/a/b'), /la organización declarada en repos\.json/], [repos('acme', []), /no hay productos con su proyecto declarado/]]) {
    const ops = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': JSON.stringify(doc) });
    await conPestana({ fuentes: fuentesCon({ ops }), env: { SITE_PIPELINES_TOKEN: 'pip' }, opciones: { urlBase: { azure: 'http://127.0.0.1:9' } } }, async ({ entrar, token, escribir }) => {
      const lead = await entrar(LEAD); const tok = await token(lead);
      for (const ruta of ['/api/config/tipos-de-pedido', '/api/config/campos-de-pedido']) {
        const r = (await escribir(ruta, lead, tok, { tipo: 'Riesgo' })).json;
        assert.strictEqual(r.ok, false, ruta);
        assert.match(r.message, esperado, `${ruta}: ${r.message}`);
      }
    });
  }
});

// ── los niveles de modelo en la pantalla ────────────────────────────────────────────────────────────────
const NIVELES_ES = ['económico', 'equilibrado', 'potente', 'máximo'];
const EQUIV = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'equivalences.json'), 'utf8')).models;
const secNiveles = (models, extras = {}) => ({ ...secModelos(models), extras: { ...secModelos(models).extras, equivalencias: EQUIV, ...extras } });
const opcionesDe = (p, n) => p.todo(n).filter((x) => x.tag === 'option');

test('T8 Modelos_SelectoresConNiveles @story-2.70 @ac-6', async () => {
  const p = await compacta(secNiveles(enNiveles(MODELOS_2)));
  // el proveedor de la noche elige un proveedor, no un nivel
  const selectores = p.todo(p.sec('modelos')).filter((n) => n.tag === 'select' && !/fable_question|codex_reviewers|nightly\.provider/.test(String(n.attrs['data-path'] || '')) && n.attrs['aria-label'] !== 'Revisor');
  assert.ok(selectores.length >= 10, `${selectores.length} selectores de modelo`);
  for (const sel of selectores) {
    const ops = opcionesDe(p, sel).filter((o) => o.attrs.value !== '');
    assert.deepStrictEqual(ops.map((o) => o.attrs.value), MOD_JS.LEVELS, `${sel.attrs['data-path']}: los cuatro niveles, en el archivo sin tilde`);
    assert.deepStrictEqual(ops.map((o) => o.textContent), NIVELES_ES, `${sel.attrs['data-path']}: en pantalla con tilde`);
  }
  assert.ok(selectores.some((s) => s.attrs['data-path'] === 'models.ceiling'), 'el del tope incluido');
  // «Por defecto» en niveles: ningún renglón de los trabajos muestra un nombre de Claude en esa columna (la tabla de
  // Anthropic muestra sus alias a propósito; la de la noche no tiene esa columna)
  for (const fila of p.tablas().filter((t) => !p.clases(t).includes('proveedores') && !p.clases(t).includes('noche')).flatMap((t) => p.renglones(t))) {
    const hoy = p.de(fila, 'hoy')[0].textContent;
    assert.doesNotMatch(hoy, /^(haiku|sonnet|opus|fable)$/, p.texto(fila));
  }
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.deepStrictEqual(MOD_JS.LEVELS.map((n) => t('en', `pantalla.nivel.${n}`)), ['economy', 'balanced', 'strong', 'max']);
});

test('Modelos_SinPreguntaDeFable — la pregunta retirada no tiene fila ni selector, aunque el perfil la traiga', async () => {
  // 🔴 rojo: vuelve la fila «Preguntar antes de usar el nivel máximo», que ya no hace nada.
  const p = await compacta(secNiveles({ reviewers: 'balanced', adversarial: { heavy: 'max', fable_question: 'never' } }));
  const filas = p.tablas().map((t) => p.renglones(t)).flat();
  assert.ok(!filas.some((r) => /Preguntar antes de usar el nivel máximo/.test(p.texto(r))), 'sin la fila');
  assert.ok(!p.todo(p.sec('modelos')).some((n) => /fable_question/.test(String(n.attrs['data-path'] || ''))), 'sin selector para la clave');
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.throws(() => t('es', 'pantalla.preguntarAntesDelNivelMaximo'), /no hay texto/, 'el texto de la fila ya no existe');
});

test('T9 Modelos_EquivalenciasDebajo @story-2.70 @ac-7', async () => {
  const lineas = (p) => p.de(p.sec('modelos'), 'equiv').map((n) => n.textContent);
  let p = await compacta(secNiveles({ reviewers: 'balanced' }));
  // la línea con los cuatro proveedores: Anthropic y OpenAI como antes Claude y Codex
  const LINEA = (anthropic, openai) => `Anthropic: ${anthropic} · OpenAI: ${openai} · Ollama: el del dev · Cursor: el del dev`;
  assert.ok(lineas(p).includes(LINEA('sonnet', 'gpt-5.6-luna')), lineas(p).join('\n'));
  // cambiar el selector cambia la línea
  const sel = p.todo(p.renglones(p.tablas()[0])[0]).find((n) => n.tag === 'select');
  sel.on.change({ target: { value: 'max' } }); await p.esperar();
  assert.ok(lineas(p).includes(LINEA('fable', EQUIV.fable)), lineas(p).join('\n'));
  // un árbol sin la equivalencia (o sin el archivo): «sin equivalencia en este árbol»
  p = await compacta(secNiveles({ reviewers: 'balanced' }, { equivalencias: { opus: 'gpt-x' } }));
  assert.ok(lineas(p).includes(LINEA('sonnet', 'sin equivalencia en este árbol')), lineas(p).join('\n'));
  p = await compacta(secNiveles({ reviewers: 'balanced' }, { equivalencias: null }));
  assert.ok(lineas(p).includes(LINEA('sonnet', 'sin equivalencia en este árbol')));
  // un archivo que está pero no se lee no se confunde con uno que falta: la línea dice por qué (fallas silenciosas)
  const roto = tmp('site-config-equiv-roto-');
  fs.mkdirSync(path.join(roto, 'build'), { recursive: true });
  fs.writeFileSync(path.join(roto, 'build', 'equivalences.json'), '{ roto');
  const leido = ORG.equivalenciasDe(roto);
  assert.strictEqual(leido.equivalencias, null);
  assert.match(leido.motivo, /^no pude leer las equivalencias de este árbol \(/);
  assert.deepStrictEqual(ORG.equivalenciasDe(tmp('site-config-sin-equiv-')), { equivalencias: null, motivo: null }, 'sin el archivo: sin motivo');
  p = await compacta(secNiveles({ reviewers: 'balanced' }, { equivalencias: null, motivoEquivalencias: leido.motivo }));
  assert.ok(lineas(p).some((l) => l.startsWith('Anthropic: sonnet · OpenAI: no pude leer las equivalencias de este árbol (')), lineas(p).join('\n'));
  // el servidor las lee de build/equivalences.json del árbol que sirve el sitio
  await conPerfil({ repos: { ...TR_BASE, models: { reviewers: 'balanced' } }, layer: capa(ORG.MODEL_LEVELS_SINCE) }, async ({ seccion }) => {
    const v = await seccion('modelos');
    assert.deepStrictEqual(v.extras.equivalencias, EQUIV);
  });
});

test('T10 Modelos_LoViejoSeProponeComoNivel @story-2.70 @ac-8', async () => {
  const viejo = { reviewers: 'sonnet', adversarial: { heavy: 'opus', fable_question: 'never' } };
  await conPerfil({ repos: { ...TR_BASE, models: viejo }, layer: capa(ORG.MODEL_LEVELS_SINCE) }, async ({ seccion, revisar }) => {
    const v = await seccion('modelos');
    assert.deepStrictEqual(v.borrador.models, { reviewers: 'balanced', adversarial: { heavy: 'strong', fable_question: 'never' } }, 'se ve en niveles');
    const p = await compacta(v);
    const val = (ruta) => p.todo(p.sec('modelos')).find((n) => n.tag === 'select' && n.attrs['data-path'] === ruta).value;
    assert.deepStrictEqual([val('models.reviewers'), val('models.adversarial.heavy')], ['balanced', 'strong']);
    // cambiar una clave: las otras viajan como nivel
    p.todo(p.sec('modelos')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'models.helpers').on.change({ target: { value: 'economy' } });
    const propuesto = (await p.revisado()).models;
    assert.deepStrictEqual(propuesto, { reviewers: 'balanced', adversarial: { heavy: 'strong', fable_question: 'never' }, helpers: 'economy' });
    const r = await revisar('modelos', { models: propuesto });
    assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
    assert.deepStrictEqual(JSON.parse(r.texto).models, propuesto, 'el archivo propuesto lleva niveles');
  });
  // sin tocar nada, lo que viaja es lo cargado, sin cambios (el original del servidor ya está en niveles)
  const p = await compacta(secNiveles(enNiveles(viejo)));
  assert.deepStrictEqual((await p.revisado()).models, enNiveles(viejo));
});

test('T11 Modelos_TopeSigueFrenando @story-2.70 @ac-9', () => {
  const TEAM = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
  const r = ORG.revisar({ seccion: 'modelos', texto: ORG.formatJson(TR_BASE), borrador: { models: { mandatory_ceiling: true, ceiling: 'balanced', reviewers: 'strong' } }, lectores: { 'team-repos.js': TEAM } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.texto, null);
  assert.deepStrictEqual(r.problems.map((x) => x.path), ['models.reviewers']);
  assert.match(r.problems[0].message, /balanced/);
  assert.doesNotMatch(r.problems[0].message, /sonnet|opus/);
});

test('T13b Modelos_CodexReviewersInherit_PideSuVersion · se revisa con el lector · no cambia nada sin la clave', () => {
  const TEAM = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
  assert.ok(ORG.versionAtLeast(ORG.CODEX_REVIEWERS_SINCE, ORG.MODEL_LEVELS_SINCE), 'posterior a los niveles');
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { codex_reviewers: 'inherit' } }).version, ORG.CODEX_REVIEWERS_SINCE);
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { reviewers: 'balanced', codex_reviewers: 'inherit' } }).version, ORG.CODEX_REVIEWERS_SINCE, 'con niveles, la mayor');
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { reviewers: 'balanced' } }).version, ORG.MODEL_LEVELS_SINCE, 'sin la clave, como hoy');
  assert.match(String(ORG.profileGateProblem(JSON.stringify(capa(ORG.MODEL_LEVELS_SINCE)), { ...TR_BASE, models: { codex_reviewers: 'inherit' } })), new RegExp(ORG.CODEX_REVIEWERS_SINCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const ok = ORG.revisar({ seccion: 'modelos', texto: ORG.formatJson(TR_BASE), borrador: { models: { codex_reviewers: 'inherit' } }, lectores: { 'team-repos.js': TEAM } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.match(ok.texto, /"codex_reviewers": "inherit"/);
  const mal = ORG.revisar({ seccion: 'modelos', texto: ORG.formatJson(TR_BASE), borrador: { models: { codex_reviewers: 'otro' } }, lectores: { 'team-repos.js': TEAM } });
  assert.strictEqual(mal.ok, false);
  assert.deepStrictEqual(mal.problems.map((x) => x.path), ['models.codex_reviewers']);
});

test('T13c Modelos_PantallaOfreceLosRevisoresDeCodex — la tabla de modelos trae el renglón de Codex, con «el modelo de cada máquina»', async () => {
  const selCodex = (p) => p.todo(p.sec('modelos')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'models.codex_reviewers');
  let p = await compacta(secModelos(MODELOS_2));
  assert.deepStrictEqual(opcionesDe(p, selCodex(p)).map((o) => o.attrs.value), ['', 'inherit'], 'el por defecto y «inherit»');
  selCodex(p).on.change({ target: { value: 'inherit' } });
  assert.deepStrictEqual((await p.revisado()).models, { ...enNiveles(MODELOS_2), codex_reviewers: 'inherit' }, 'elegir «inherit» escribe la clave');
  p = await compacta(secModelos({ ...MODELOS_2, codex_reviewers: 'inherit' }));
  selCodex(p).on.change({ target: { value: '' } });
  assert.deepStrictEqual((await p.revisado()).models, enNiveles(MODELOS_2), 'volver al por defecto la saca');
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'org-config.js'), 'utf8');
  assert.match(src, /'codex_reviewers'/, 'el editor de modelos pone la clave');
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const claves = ['pantalla.losRevisoresEnCodex', 'pantalla.elEquivalenteDeCadaNivel', 'pantalla.elModeloDeCadaMaquina'];
  for (const k of claves) {
    assert.ok(src.includes(`'${k}'`), `el editor usa ${k}`);
    assert.ok(TEXTOS[k] && TEXTOS[k].es && TEXTOS[k].en, `falta el texto ${k} en los dos idiomas`);
  }
});

test('T13 Modelos_NivelesPidenSuVersion @story-2.70 @ac-11', async () => {
  assert.ok(ORG.versionAtLeast(ORG.MODEL_LEVELS_SINCE, ORG.MODELS_SINCE), 'la de los niveles es posterior');
  assert.notStrictEqual(ORG.MODEL_LEVELS_SINCE, ORG.MODELS_SINCE);
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { reviewers: 'sonnet' } }).version, ORG.MODELS_SINCE, 'con nombres, la de siempre');
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { reviewers: 'balanced' } }).version, ORG.MODEL_LEVELS_SINCE);
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { session: { heavy: 'max' } } }).version, ORG.MODEL_LEVELS_SINCE, 'un nivel adentro de un objeto');
  assert.match(String(ORG.profileGateProblem(JSON.stringify(capa(ORG.MODELS_SINCE)), { ...TR_BASE, models: { reviewers: 'balanced' } })), new RegExp(ORG.MODEL_LEVELS_SINCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.strictEqual(ORG.profileGateProblem(JSON.stringify(capa(ORG.MODEL_LEVELS_SINCE)), { ...TR_BASE, models: { reviewers: 'balanced' } }), null);
  assert.strictEqual(ORG.profileGateProblem(JSON.stringify(capa(ORG.MODELS_SINCE)), { ...TR_BASE, models: { reviewers: 'sonnet' } }), null);
  // un comentario cuyo texto es un nivel no es un nivel: ni pide la versión ni se traduce
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { _nota: 'economy', reviewers: 'haiku' } }).version, ORG.MODELS_SINCE);
  const TEAM = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
  assert.deepStrictEqual(ORG.modelosEnNiveles({ _nota: 'opus', helpers: 'haiku' }, TEAM), { _nota: 'opus', helpers: 'economy' });
});

// ── los modelos por proveedor ───────────────────────────────────────────────────────────────────────────
const PROVS = ['anthropic', 'openai', 'ollama', 'cursor'];
/** La sección de modelos con los valores por defecto de cada proveedor, como los manda el servidor. */
const secProveedores = (models, extras = {}) => {
  const base = secNiveles(models);
  return { ...base, extras: { ...base.extras, proveedores: ORG.proveedoresDe(ROOT), ...extras } };
};
const tablaDe = (p, prov) => p.tablas().find((t) => p.clases(t).includes('proveedores') && t.attrs['data-proveedor'] === prov);
const celdaDe = (p, prov, nivel) => p.todo(p.sec('modelos')).find((n) => n.attrs['data-path'] === `models.providers.${prov}.${nivel}`);
const revisarModelos = (models) => ORG.revisar({ seccion: 'modelos', texto: ORG.formatJson(TR_BASE), borrador: { models }, lectores: { 'team-repos.js': TR } });

test('T35 Proveedores_CuatroTablas_AnthropicFija @story-2.73 @ac-27', async () => {
  const p = await compacta(secProveedores({ reviewers: 'balanced' }));
  for (const prov of PROVS) {
    const t = tablaDe(p, prov);
    assert.ok(t, `la tabla de ${prov}`);
    assert.strictEqual(p.renglones(t).length, 4, `${prov}: un renglón por nivel`);
  }
  assert.strictEqual(p.todo(tablaDe(p, 'anthropic')).filter((n) => n.tag === 'input' || n.tag === 'select').length, 0, 'Anthropic, de sólo lectura');
  assert.deepStrictEqual(p.renglones(tablaDe(p, 'anthropic')).map((r) => p.de(r, 'hoy')[0].textContent), ['haiku', 'sonnet', 'opus', 'fable']);
  assert.deepStrictEqual(p.renglones(tablaDe(p, 'openai')).map((r) => p.de(r, 'hoy')[0].textContent), ['haiku', 'sonnet', 'opus', 'fable'].map((m) => EQUIV[m]), 'OpenAI: los de hoy');
  for (const prov of ['ollama', 'cursor']) assert.deepStrictEqual(p.renglones(tablaDe(p, prov)).map((r) => p.de(r, 'hoy')[0].textContent), Array(4).fill('el del dev'), prov);
  assert.match(p.texto(p.sec('modelos')), /Cursor está en prueba: la tabla se guarda pero todavía no se aplica/);
});

test('T36 Proveedores_EditarEscribeProviders @story-2.73 @ac-28', async () => {
  const p = await compacta(secProveedores({ reviewers: 'balanced', providers: { ollama: { balanced: 'gpt-oss:120b-cloud' } } }));
  celdaDe(p, 'ollama', 'economy').on.input({ target: { value: 'gemma4:31b-cloud' } });
  celdaDe(p, 'ollama', 'balanced').on.input({ target: { value: '' } });
  const propuesto = (await p.revisado()).models;
  assert.deepStrictEqual(propuesto.providers, { ollama: { economy: 'gemma4:31b-cloud' } }, 'la escrita entra; la vaciada sale');
  const ok = revisarModelos({ providers: { ollama: { economy: 'gemma4:31b-cloud' } } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
  assert.match(ok.texto, /"economy": "gemma4:31b-cloud"/);
  const mal = revisarModelos({ providers: { ollama: { economy: 'a b' } } });
  assert.strictEqual(mal.ok, false);
  assert.deepStrictEqual(mal.problems.map((x) => x.path), ['models.providers.ollama.economy']);
  assert.match(mal.problems[0].message, /sin espacios/, 'el mensaje del lector');
  // vaciar la última celda saca la tabla entera
  const q = await compacta(secProveedores({ providers: { ollama: { economy: 'x' } } }));
  celdaDe(q, 'ollama', 'economy').on.input({ target: { value: '' } });
  assert.strictEqual((await q.revisado()).models.providers, undefined);
});

test('T37 Permitidos_FueraDeLaListaFrenaProponer @story-2.73 @ac-29', async () => {
  const fuera = revisarModelos({ providers: { ollama: { economy: 'gemma4:31b-cloud' } }, allowed: { ollama: ['gpt-oss:120b-cloud'] } });
  assert.strictEqual(fuera.ok, false);
  assert.strictEqual(fuera.texto, null);
  assert.deepStrictEqual(fuera.problems.map((x) => x.path), ['models.providers.ollama.economy']);
  assert.match(fuera.problems[0].message, /no está entre los permitidos de ollama/);
  const dentro = revisarModelos({ providers: { ollama: { economy: 'gpt-oss:120b-cloud' } }, allowed: { ollama: ['gpt-oss:120b-cloud'] } });
  assert.strictEqual(dentro.ok, true, JSON.stringify(dentro.problems));
  // la lista se ofrece como sugerencias de cada celda de ese proveedor, y se edita en su campo
  const p = await compacta(secProveedores({ allowed: { ollama: ['gpt-oss:120b-cloud', 'gemma4:31b-cloud'] } }));
  const celda = celdaDe(p, 'ollama', 'economy');
  const lista = p.todo(p.sec('modelos')).find((n) => n.tag === 'datalist' && n.attrs.id === celda.attrs.list);
  assert.ok(lista, 'un datalist enlazado');
  assert.deepStrictEqual(lista.hijos.map((o) => o.attrs.value), ['gpt-oss:120b-cloud', 'gemma4:31b-cloud']);
  const campoLista = p.todo(p.sec('modelos')).find((n) => n.attrs['data-path'] === 'models.allowed.ollama');
  campoLista.on.input({ target: { value: 'gpt-oss:120b-cloud, qwen3:480b-cloud' } });
  assert.deepStrictEqual((await p.revisado()).models.allowed, { ollama: ['gpt-oss:120b-cloud', 'qwen3:480b-cloud'] });
  campoLista.on.input({ target: { value: ' ' } });
  assert.strictEqual((await p.revisado()).models.allowed, undefined, 'vacío saca la lista');
});

// un árbol de la organización anterior a la historia 4.15: su nightly-model.js no trae la tabla de combinaciones, y el
// sitio muestra la fila vieja (proveedor y nivel)
const arbolViejo = () => ({ proveedores: { ...ORG.proveedoresDe(ROOT), combos: null, llaveUnica: null } });

test('T38 Noche_FilaProveedorYNivel @story-2.73 @ac-30', async () => {
  const fila = (p) => p.renglones(p.tablas().find((t) => p.clases(t).includes('noche')))[0];
  const selProv = (p) => p.todo(p.sec('modelos')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'models.nightly.provider');
  let p = await compacta(secProveedores({ providers: { ollama: { economy: 'gemma4:31b-cloud' } }, nightly: { provider: 'ollama', level: 'economy' } }, arbolViejo()));
  assert.deepStrictEqual(p.todo(selProv(p)).filter((n) => n.tag === 'option').map((o) => o.attrs.value), ['', 'anthropic', 'ollama'], 'sólo Anthropic y Ollama');
  assert.match(p.texto(fila(p)), /hoy: gemma4:31b-cloud/);
  assert.match(p.texto(fila(p)), /OLLAMA_API_KEY/);
  selProv(p).on.change({ target: { value: 'anthropic' } }); await p.esperar();
  assert.match(p.texto(fila(p)), /hoy: haiku/);
  assert.match(p.texto(fila(p)), /ANTHROPIC_API_KEY/);
  assert.deepStrictEqual((await p.revisado()).models.nightly, { provider: 'anthropic', level: 'economy' });
  p = await compacta(secProveedores({ nightly: { provider: 'ollama', level: 'balanced' } }, arbolViejo()));
  assert.match(p.texto(fila(p)), /sin modelo cargado para este nivel/);
  const frenado = revisarModelos({ nightly: { provider: 'ollama', level: 'balanced' } });
  assert.strictEqual(frenado.ok, false);
  assert.deepStrictEqual(frenado.problems.map((x) => x.path), ['models.nightly']);
  assert.match(frenado.problems[0].message, /sin modelo cargado/);
  assert.strictEqual(revisarModelos({ nightly: { provider: 'anthropic' } }).ok, true);
});

test('T38b Noche_ConTope_ElSitioMiraElNivelRecortado @story-2.73 @ac-25 @ac-30 — el sitio y la noche deciden igual', async () => {
  // falso negativo de antes: con tope economy y sin modelo en economy, la noche no corre: el sitio frena
  const sinModelo = revisarModelos({ mandatory_ceiling: true, ceiling: 'economy', providers: { ollama: { strong: 'acme-good' } }, nightly: { provider: 'ollama', level: 'strong' } });
  assert.strictEqual(sinModelo.ok, false);
  assert.deepStrictEqual(sinModelo.problems.map((x) => x.path), ['models.nightly']);
  assert.match(sinModelo.problems[0].message, /economy/);
  // falso positivo de antes: con modelo en economy, la noche corre aunque strong esté vacío: el sitio deja proponer
  const conModelo = revisarModelos({ mandatory_ceiling: true, ceiling: 'economy', providers: { ollama: { economy: 'acme-good' } }, nightly: { provider: 'ollama', level: 'strong' } });
  assert.strictEqual(conModelo.ok, true, JSON.stringify(conModelo.problems));
  // la fila dice el modelo que va a usar, con el tope aplicado
  const p = await compacta(secProveedores({ mandatory_ceiling: true, ceiling: 'economy', providers: { ollama: { economy: 'acme-good' } }, nightly: { provider: 'ollama', level: 'strong' } }, arbolViejo()));
  const fila = p.renglones(p.tablas().find((t) => p.clases(t).includes('noche')))[0];
  assert.match(p.texto(fila), /hoy: acme-good/);
});

test('T18 SiteConfig_NightlyRow_AccessProviderModel @story-4.15 @ac-13 @ac-20', async () => {
  const sec = (p) => p.sec('modelos');
  const fila = (p) => p.renglones(p.tablas().find((t) => p.clases(t).includes('noche')))[0];
  const sel = (p, ruta) => p.todo(sec(p)).find((n) => (n.tag === 'select' || n.tag === 'input') && n.attrs['data-path'] === ruta);
  const opciones = (p, ruta) => p.todo(sel(p, ruta)).filter((n) => n.tag === 'option');
  const habilitadas = (p, ruta) => opciones(p, ruta).filter((o) => !o.attrs.disabled).map((o) => o.attrs.value);
  const cambiar = async (p, ruta, v) => { sel(p, ruta).on.change({ target: { value: v } }); await p.esperar(); };

  // una configuración vieja se muestra como su equivalente, sin tocar el archivo
  let p = await compacta(secProveedores({ providers: { ollama: { economy: 'gemma4:31b-cloud' } }, nightly: { provider: 'ollama', level: 'economy' } }));
  assert.deepStrictEqual([sel(p, 'models.nightly.access').value, sel(p, 'models.nightly.provider').value, sel(p, 'models.nightly.model').value], ['api_key', 'ollama', 'gemma4:31b-cloud']);
  assert.match(p.texto(fila(p)), /NIGHTLY_MODEL_KEY/);
  assert.match(p.texto(fila(p)), /al guardar/);
  assert.deepStrictEqual((await p.revisado()).models.nightly, { provider: 'ollama', level: 'economy' }, 'mirar no cambia nada');

  // la suscripción: sólo Anthropic; OpenAI y Ollama deshabilitadas, con su motivo
  await cambiar(p, 'models.nightly.access', 'subscription');
  assert.deepStrictEqual(habilitadas(p, 'models.nightly.provider'), ['anthropic']);
  const ollamaSus = opciones(p, 'models.nightly.provider').find((o) => o.attrs.value === 'ollama');
  assert.match(ollamaSus.attrs.text || ollamaSus.textContent || '', /Ollama Cloud se usa con su llave/);
  assert.deepStrictEqual(habilitadas(p, 'models.nightly.model'), ['haiku', 'sonnet', 'opus', 'fable']);
  await cambiar(p, 'models.nightly.model', 'sonnet');
  assert.deepStrictEqual((await p.revisado()).models.nightly, { access: 'subscription', provider: 'anthropic', model: 'sonnet' }, 'sin provider viejo ni level');
  assert.match(p.texto(fila(p)), /claude setup-token/);

  // local: sólo Ollama, con su dirección
  await cambiar(p, 'models.nightly.access', 'local');
  assert.deepStrictEqual(habilitadas(p, 'models.nightly.provider'), ['ollama']);
  sel(p, 'models.nightly.url').on.input({ target: { value: 'http://ollama.interno:11434' } });
  await cambiar(p, 'models.nightly.model', 'gemma4:31b-cloud');
  assert.deepStrictEqual((await p.revisado()).models.nightly, { access: 'local', provider: 'ollama', model: 'gemma4:31b-cloud', url: 'http://ollama.interno:11434' });
  assert.match(p.texto(fila(p)), /sin llave/);

  // sin forma: sin modelo de noche
  await cambiar(p, 'models.nightly.access', '');
  assert.strictEqual((await p.revisado()).models.nightly, undefined);

  // los permitidos y el tope recortan el selector de modelo
  p = await compacta(secProveedores({ mandatory_ceiling: true, ceiling: 'balanced', allowed: { anthropic: ['haiku', 'sonnet', 'opus'] }, nightly: { access: 'api_key', provider: 'anthropic', model: 'haiku' } }));
  assert.deepStrictEqual(habilitadas(p, 'models.nightly.model'), ['haiku', 'sonnet']);

  // el servidor no deja proponer una elección sin modelo
  const sinModelo = revisarModelos({ nightly: { access: 'api_key', provider: 'ollama' } });
  assert.strictEqual(sinModelo.ok, false);
  assert.ok(sinModelo.problems.some((x) => String(x.path).startsWith('models.nightly')), JSON.stringify(sinModelo.problems));
  assert.strictEqual(revisarModelos({ nightly: { access: 'api_key', provider: 'ollama', model: 'gemma4:31b-cloud' } }).ok, true);

  // un árbol anterior: la fila vieja, sin la suscripción
  p = await compacta(secProveedores({ nightly: { provider: 'anthropic', level: 'economy' } }, arbolViejo()));
  assert.ok(!sel(p, 'models.nightly.access'), 'sin selector de forma');
  assert.deepStrictEqual(opciones(p, 'models.nightly.provider').map((o) => o.attrs.value), ['', 'anthropic', 'ollama']);

  // los textos nuevos, en los dos idiomas, y usados por el código
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'org-config.js'), 'utf8');
  for (const k of ['pantalla.nocheForma', 'pantalla.nocheModelo', 'pantalla.nocheDireccion', 'pantalla.nocheSinForma', 'pantalla.nocheLlaveUnica', 'pantalla.nocheTokenSuscripcion', 'pantalla.nocheLocalSinLlave', 'pantalla.nocheFormaVieja']) {
    assert.ok(src.includes(`'${k}'`), `el código usa ${k}`);
    assert.ok(TEXTOS[k] && TEXTOS[k].es && TEXTOS[k].en, `falta ${k} en los dos idiomas`);
  }
  for (const a of ['subscription', 'api_key', 'local']) assert.ok(TEXTOS[`pantalla.nocheAcceso.${a}`] && TEXTOS[`pantalla.nocheAcceso.${a}`].en, a);
});

test('R4 SiteConfig_NightlyChoice_CeilingWithoutModel_Blocks @story-4.15 @ac-13 — regresión del pase adversarial: el sitio frena lo que la noche no corre', () => {
  const tope = { mandatory_ceiling: true, ceiling: 'economy' };
  const sinModelo = revisarModelos({ ...tope, providers: { ollama: { strong: 'big-model' } }, nightly: { access: 'api_key', provider: 'ollama', model: 'big-model' } });
  assert.strictEqual(sinModelo.ok, false);
  assert.deepStrictEqual(sinModelo.problems.map((x) => x.path), ['models.nightly']);
  assert.match(sinModelo.problems[0].message, /economy/);
  const inherit = revisarModelos({ ...tope, providers: { ollama: { economy: 'inherit', strong: 'big-model' } }, nightly: { access: 'api_key', provider: 'ollama', model: 'big-model' } });
  assert.strictEqual(inherit.ok, false, 'el modelo del tope «inherit» tampoco');
  // con modelo en el nivel del tope, se recorta y se deja proponer; un modelo sin tabla, también
  assert.strictEqual(revisarModelos({ ...tope, providers: { ollama: { economy: 'chico', strong: 'big-model' } }, nightly: { access: 'api_key', provider: 'ollama', model: 'big-model' } }).ok, true);
  assert.strictEqual(revisarModelos({ ...tope, nightly: { access: 'api_key', provider: 'ollama', model: 'sin-tabla' } }).ok, true);
});

test('T19 SiteConfig_NightlyAccess_AsksHarnessVersion @story-4.15 @ac-14', () => {
  const nueva = { nightly: { access: 'api_key', provider: 'ollama', model: 'gemma4:31b-cloud' } };
  assert.ok(ORG.NIGHTLY_ACCESS_SINCE, 'la constante exportada');
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: nueva }).version, ORG.NIGHTLY_ACCESS_SINCE);
  assert.ok(!ORG.versionQuePide({ ...TR_BASE, models: nueva }).claves.includes('models.nightly.access'), 'una clave anidada no entra en la lista');
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { nightly: { provider: 'ollama', level: 'economy' } } }).version, ORG.MODEL_PROVIDERS_SINCE, 'la forma vieja pide lo de antes');
  // con otra clave que pide una versión más alta, la más alta
  const masAlta = ORG.versionQuePide({ ...TR_BASE, models: nueva, story_index: { mode: 'generated' } });
  assert.ok(ORG.versionAtLeast(masAlta.version, ORG.NIGHTLY_ACCESS_SINCE) && ORG.versionAtLeast(masAlta.version, ORG.STORY_INDEX_SINCE || '0'), masAlta.version);
});

test('T36b Proveedores_NoReordenaLasClavesDelArchivo @story-2.73 @ac-28 — cambiar otra cosa no mueve las tablas', async () => {
  const p = await compacta(secProveedores({ providers: { ollama: { economy: 'acme-x' } }, nightly: { provider: 'ollama' }, mandatory_ceiling: true, ceiling: 'strong', reviewers: 'balanced' }));
  p.todo(p.sec('modelos')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'models.ceiling').on.change({ target: { value: 'max' } });
  assert.deepStrictEqual(Object.keys((await p.revisado()).models), ['providers', 'nightly', 'mandatory_ceiling', 'ceiling', 'reviewers']);
});

test('T39 Equivalencias_LineaConLosCuatroProveedores @story-2.73 @ac-31', async () => {
  const lineas = (p) => p.de(p.sec('modelos'), 'equiv').map((n) => n.textContent);
  let p = await compacta(secProveedores({ reviewers: 'balanced', providers: { ollama: { balanced: 'gpt-oss:120b-cloud' } } }));
  assert.ok(lineas(p).includes(`Anthropic: sonnet · OpenAI: ${EQUIV.sonnet} · Ollama: gpt-oss:120b-cloud · Cursor: el del dev`), lineas(p).join('\n'));
  p = await compacta(secProveedores({ reviewers: 'strong' }));
  assert.ok(lineas(p).includes(`Anthropic: opus · OpenAI: ${EQUIV.opus} · Ollama: el del dev · Cursor: el del dev`), lineas(p).join('\n'));
  const sinEq = await compacta({ ...secProveedores({ reviewers: 'balanced' }), extras: { ...secProveedores({ reviewers: 'balanced' }).extras, equivalencias: null, motivoEquivalencias: 'no pude leer las equivalencias de este árbol (x)' } });
  assert.ok(lineas(sinEq).includes('Anthropic: sonnet · OpenAI: no pude leer las equivalencias de este árbol (x) · Ollama: el del dev · Cursor: el del dev'), lineas(sinEq).join('\n'));
});

test('T40 Proveedores_PidenSuVersion @story-2.73 @ac-32', () => {
  assert.ok(ORG.versionAtLeast(ORG.MODEL_PROVIDERS_SINCE, ORG.MODEL_LEVELS_SINCE));
  assert.ok(ORG.versionAtLeast(ORG.MODEL_PROVIDERS_SINCE, ORG.CODEX_REVIEWERS_SINCE));
  assert.notStrictEqual(ORG.MODEL_PROVIDERS_SINCE, ORG.CODEX_REVIEWERS_SINCE);
  for (const models of [{ providers: { ollama: { economy: 'x' } } }, { allowed: { ollama: ['x'] } }, { nightly: { provider: 'anthropic' } }]) {
    assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models }).version, ORG.MODEL_PROVIDERS_SINCE, JSON.stringify(models));
    assert.match(String(ORG.profileGateProblem(JSON.stringify(capa(ORG.CODEX_REVIEWERS_SINCE)), { ...TR_BASE, models })), new RegExp(ORG.MODEL_PROVIDERS_SINCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { reviewers: 'balanced' } }).version, ORG.MODEL_LEVELS_SINCE);
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: { reviewers: 'sonnet' } }).version, ORG.MODELS_SINCE);
});

test('T41 Textos_ProveedoresEnEsYEn @story-2.73 @ac-33', () => {
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'org-config.js'), 'utf8');
  const claves = ['pantalla.porProveedor', 'pantalla.porProveedorAyuda', 'pantalla.proveedor.anthropic', 'pantalla.proveedor.openai', 'pantalla.proveedor.ollama',
    'pantalla.proveedor.cursor', 'pantalla.columnaNivel', 'pantalla.elDelDev', 'pantalla.anthropicFija', 'pantalla.cursorNoSeAplica', 'pantalla.permitidos',
    'pantalla.permitidosAyuda', 'pantalla.elProcesoDeLaNoche', 'pantalla.nocheProveedor', 'pantalla.nocheSinConfigurar', 'pantalla.nocheSinProveedor', 'pantalla.nocheHoy',
    'pantalla.nocheSinModelo', 'pantalla.nocheLlave', 'pantalla.equivalenciaDelNivel', 'org.nocheSinModelo'];
  for (const k of claves) {
    // los nombres de proveedor se arman con su prefijo y el proveedor
    const usado = k.startsWith('pantalla.proveedor.') ? src.includes("'pantalla.proveedor.'") : src.includes(`'${k}'`);
    assert.ok(usado, `el código usa ${k}`);
    assert.ok(TEXTOS[k] && TEXTOS[k].es && TEXTOS[k].en, `falta ${k} en los dos idiomas`);
  }
});

test('T42 Guias_MencionanProveedoresYModelsEnv @story-2.73 @ac-34', () => {
  const leer = (f) => fs.readFileSync(path.join(ROOT, 'guides', f), 'utf8');
  for (const f of ['organization-site.md', 'organization-site.en.md']) {
    const g = leer(f);
    assert.match(g, /models\.providers/, `${f}: las tablas`);
    assert.match(g, /models\.allowed/, `${f}: los permitidos`);
    assert.match(g, /models\.nightly/, `${f}: la fila de la noche`);
  }
  for (const f of ['integrations/ollama.md', 'integrations/ollama.en.md']) {
    const g = leer(f);
    assert.match(g, /eval "\$\(node .*models-env\.js/, `${f}: la función con models-env.js`);
    assert.match(g, /codex_reviewers: inherit/, `${f}: la relación con codex_reviewers`);
    assert.match(g, /models\.providers\.ollama|tabla de Ollama|Ollama table/, f);
  }
});

test('T43 SinProveedores_PantallaIgualALaFoto @story-2.73 @ac-35', async () => {
  const p = await compacta(secProveedores({ reviewers: 'balanced' }));
  const deTrabajos = p.tablas().filter((t) => !p.clases(t).includes('proveedores') && !p.clases(t).includes('noche'));
  assert.deepStrictEqual(deTrabajos.map((t) => p.renglones(t).length), [2, 3, 3, 4, 1], 'las tablas de trabajos como antes');
  const sel = p.todo(p.renglones(deTrabajos[0])[0]).find((n) => n.tag === 'select');
  assert.strictEqual(sel.value, 'balanced');
  assert.match(p.texto(p.renglones(deTrabajos[0])[0]), /Primera vuelta \| la primera revisión del trabajo terminado \| equilibrado/);
  // sin tocar nada, lo que viaja no trae ninguna de las claves nuevas
  const viaja = (await p.revisado()).models;
  for (const k of ['providers', 'allowed', 'nightly']) assert.strictEqual(viaja[k], undefined, k);
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, models: viaja }).version, ORG.MODEL_LEVELS_SINCE);
});

// ── la herramienta de horas se elige en Integraciones ────────────────────────────────────────────────────────────────
// Las opciones salen de los manifiestos de integrations/ del árbol (el servidor las manda en `extras.horas`); con
// Solidtime, la pantalla pide la URL de la instancia y dice el comando del token, que nunca pide.
const HORAS = [{ name: 'clockify', label: 'Clockify', url: false, token: null }, { name: 'solidtime', label: 'Solidtime', url: true, token: 'harness.js config set solidtime.token' }];
const secHoras = (i) => ({ ...secInteg(i), extras: { horas: HORAS } });

test('Config_TimeTrackingSelector_SavesKey @story-7.40 @ac-10', async () => {
  // el servidor manda las herramientas de los manifiestos del árbol
  await conEquipo({}, async ({ seccion }) => {
    const ex = (await seccion('integraciones')).extras;
    assert.deepStrictEqual(ex.horas.map((h) => [h.name, h.label, h.url]), [['clockify', 'Clockify', false], ['solidtime', 'Solidtime', true]]);
    assert.match(ex.horas[1].token, /harness\.js config set solidtime\.token/);
  });
  // la pantalla: el primer renglón es «Registro de horas», con Ninguno y las de los manifiestos
  let p = await compacta(secHoras(INTEG));
  const sel = () => p.todo(p.renglones(p.tablas()[0])[0]).find((n) => n.tag === 'select');
  assert.match(p.texto(p.renglones(p.tablas()[0])[0]), /Registro de horas/);
  assert.deepStrictEqual(sel().hijos.map((o) => o.attrs.value), ['', 'none', 'clockify', 'solidtime']);
  assert.strictEqual(sel().value, 'clockify', 'la llave vieja prendida se muestra como Clockify');
  assert.ok(!p.todo(p.sec('integraciones')).some((n) => n.attrs['data-path'] === 'integrations.clockify'), 'ya no hay renglón de la llave vieja');
  // elegir Solidtime: aparece la URL, el comando del token, y ningún campo para el token
  sel().on.change({ target: { value: 'solidtime' } });
  const url = p.todo(p.sec('integraciones')).find((n) => n.tag === 'input' && n.attrs['data-path'] === 'integrations.solidtime.url');
  assert.ok(url, 'pide la URL de la instancia');
  assert.match(p.textoDe('integraciones'), /harness\.js config set solidtime\.token/);
  assert.ok(!p.todo(p.sec('integraciones')).some((n) => /token/i.test(String(n.attrs['data-path'] || ''))), 'nunca pide el token');
  url.on.input({ target: { value: 'https://horas.acme.example' } });
  const { clockify: _vieja, ...sinVieja } = INTEG;
  assert.deepStrictEqual((await p.revisado()).integrations, { ...sinVieja, timeTracking: 'solidtime', solidtime: { url: 'https://horas.acme.example' } }, 'la clave nueva y la URL; la llave vieja sale');
  // con la llave vieja apagada se muestra Ninguno; elegir Clockify no pide URL
  p = await compacta(secHoras({ ...INTEG, clockify: false }));
  assert.strictEqual(sel().value, 'none');
  sel().on.change({ target: { value: 'clockify' } });
  assert.ok(!p.todo(p.sec('integraciones')).some((n) => n.attrs['data-path'] === 'integrations.solidtime.url'));
  assert.deepStrictEqual((await p.revisado()).integrations, { ...sinVieja, timeTracking: 'clockify' });
  // el servidor: una URL sin https:// se rechaza; https y localhost pasan
  const rev = (doc) => ORG.revisar({ seccion: 'integraciones', texto: ORG.formatJson(PERFIL_TYCON), borrador: doc, lectores: { 'harness-config': TC } });
  const { clockify: _c, ...integSinVieja } = PERFIL_TYCON.integrations;
  assert.deepStrictEqual(rev({ integrations: { ...integSinVieja, timeTracking: 'solidtime', solidtime: { url: 'http://horas.acme.example' } } }).problems.map((x) => x.path), ['integrations.solidtime.url']);
  for (const u of ['https://horas.acme.example', 'http://localhost:8080']) {
    const r = rev({ integrations: { ...integSinVieja, timeTracking: 'solidtime', solidtime: { url: u } } });
    assert.strictEqual(r.ok, true, `${u}: ${JSON.stringify(r.problems)}`);
    assert.strictEqual(JSON.parse(r.texto).integrations.solidtime.url, u, 'la URL llega al archivo');
  }
  // las hojas de cada herramienta salen de su manifiesto: la de Solidtime es de la sección; una que nadie declara, no
  const integ = ORG.seccionPorId('integraciones');
  assert.deepStrictEqual(ORG.hojasAjenas(integ, { integrations: {} }, { integrations: { timeTracking: 'solidtime', solidtime: { url: 'https://h' } } }), []);
  assert.deepStrictEqual(ORG.hojasAjenas(integ, { integrations: {} }, { integrations: { acme: { url: 'https://h' } } }), ['integrations.acme.url']);
  // como la lee la máquina: un valor con mayúsculas o espacios se reconoce, y con Solidtime aparece su URL
  p = await compacta(secHoras({ ...INTEG, timeTracking: ' Solidtime ' }));
  assert.strictEqual(sel().value, 'solidtime');
  assert.ok(p.todo(p.sec('integraciones')).some((n) => n.attrs['data-path'] === 'integrations.solidtime.url'));
  // una herramienta que el perfil tiene y este sitio no ofrece se muestra dicha; los manifiestos rotos, también
  p = await compacta({ ...secInteg({ ...INTEG, timeTracking: 'harvest' }), extras: { horas: HORAS, horasProblemas: ['la integración acme tiene el manifiesto roto (x): no se ofrece'] } });
  assert.strictEqual(sel().value, 'harvest');
  assert.match(p.texto(p.renglones(p.tablas()[0])[0]), /harvest \(este sitio no la ofrece\)/);
  assert.match(p.textoDe('integraciones'), /acme tiene el manifiesto roto/);
});

// ── la plataforma de cada área se elige entre los conectores que la pueden atender ──────────────────────────────────
// El servidor manda cada conector de plataforma con las áreas que su manifiesto le permite, por sus operaciones: la del
// equipo pide abrir pedidos de cambio, la de los pedidos de trabajo pide crearlos y la de la cola pide leerla. ClickUp
// sólo hace tarjetas (A432): no se ofrece como plataforma del equipo ni de la cola. Y GitLab, cuya cola el arnés no lee,
// tampoco se ofrece para la cola.
// 🔴 Falla con: cada conector ofrecido en las tres áreas, sin mirar lo que declara.
const PLATAFORMAS = [
  { name: 'github', label: 'GitHub', areas: ['default', 'workItems', 'queue'] },
  { name: 'clickup', label: 'ClickUp', areas: ['workItems'] },
  { name: 'gitlab', label: 'GitLab', areas: ['default', 'workItems'] },
];
test('Config_PlatformAreas_OfferOnlyWhatTheConnectorDoes @A432', async () => {
  // el servidor: las áreas salen de las operaciones de cada manifiesto del árbol
  await conEquipo({}, async ({ seccion }) => {
    const pl = (await seccion('integraciones')).extras.plataformas;
    const areas = Object.fromEntries(pl.map((x) => [x.name, x.areas]));
    assert.deepStrictEqual(areas.github, ['default', 'workItems', 'queue']);
    assert.deepStrictEqual(areas['azure-devops'], ['default', 'workItems', 'queue']);
    assert.deepStrictEqual(areas.gitlab, ['default', 'workItems'], 'el arnés no lee la cola de GitLab');
    assert.deepStrictEqual(areas.clickup, ['workItems'], 'ClickUp sólo para las tarjetas');
  });
  // la pantalla: cada área ofrece sólo los que la pueden atender
  const p = await compacta({ ...secInteg(INTEG), extras: { horas: HORAS, plataformas: PLATAFORMAS } });
  const selDe = (area) => p.todo(p.sec('integraciones')).find((n) => n.tag === 'select' && n.attrs['data-path'] === `integrations.platform.${area}`);
  const ofrece = (area) => selDe(area).hijos.map((o) => o.attrs.value).filter(Boolean);
  assert.deepStrictEqual(ofrece('default'), ['github', 'gitlab']);
  assert.deepStrictEqual(ofrece('workItems'), ['github', 'clickup', 'gitlab']);
  assert.deepStrictEqual(ofrece('queue'), ['github']);
  // elegir ClickUp para los pedidos de trabajo escribe integrations.platform.workItems
  selDe('workItems').on.change({ target: { value: 'clickup' } });
  assert.deepStrictEqual((await p.revisado()).integrations.platform, { workItems: 'clickup' });
  // un perfil que ya tiene ClickUp en un área que no lo admite lo muestra dicho, sin borrarlo
  const q = await compacta({ ...secInteg({ ...INTEG, platform: { queue: 'clickup' } }), extras: { horas: HORAS, plataformas: PLATAFORMAS } });
  const cola = q.todo(q.sec('integraciones')).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'integrations.platform.queue');
  assert.strictEqual(cola.value, 'clickup');
  assert.match(q.texto(cola), /clickup \(este sitio no la ofrece\)/);
});

test('Config_TimeTracking_RaisesRequiresAndDropsOldKey @story-7.40 @ac-10', { skip: SIN_BACKEND }, async () => {
  // la función: la capa sube a la versión que lee la clave nueva sólo cuando el pedido la cambia y la capa pide menos
  const antes = { integrations: { clockify: true } };
  const despues = { integrations: { timeTracking: 'solidtime' } };
  const sube = ORG.timeTrackingLayer({ layerText: JSON.stringify(capa(ORG.RESPONSE_SINCE)), actual: antes, doc: despues });
  assert.strictEqual(sube.archivo, 'team-layer.json');
  assert.deepStrictEqual(JSON.parse(sube.contenido).requires.harness, `>= ${ORG.TIME_TRACKING_SINCE}`);
  assert.strictEqual(ORG.TIME_TRACKING_SINCE, '2026.10.21.15', 'la versión que publicó la tanda A, la primera que lee integrations.timeTracking');
  assert.strictEqual(ORG.timeTrackingLayer({ layerText: JSON.stringify(capa(ORG.TIME_TRACKING_SINCE)), actual: antes, doc: despues }), null, 'ya pide lo suficiente');
  assert.strictEqual(ORG.timeTrackingLayer({ layerText: JSON.stringify(capa(ORG.RESPONSE_SINCE)), actual: despues, doc: despues }), null, 'no la cambia');
  assert.match(ORG.timeTrackingLayer({ layerText: '{ roto', actual: antes, doc: despues }).problema, /team-layer\.json/);
  // la capa con la marca de orden de bytes la lee como la máquina; la que no tiene la forma «>= x» no se pisa
  const conBom = ORG.timeTrackingLayer({ layerText: `﻿${JSON.stringify({ schema: 1, name: 'acme', ...capa(ORG.RESPONSE_SINCE) })}`, actual: antes, doc: despues });
  assert.deepStrictEqual(JSON.parse(conBom.contenido), { schema: 1, name: 'acme', requires: { harness: `>= ${ORG.TIME_TRACKING_SINCE}` } }, 'sube y conserva lo demás');
  assert.match(ORG.timeTrackingLayer({ layerText: JSON.stringify({ requires: { harness: '2026.10.01.1' } }), actual: antes, doc: despues }).problema, /no «>= versión»/);
  // sin capa ninguna máquina aplica el perfil: no hay versión que subir, y no se inventa una declaración incompleta
  assert.strictEqual(ORG.timeTrackingLayer({ layerText: null, actual: antes, doc: despues }), null);
  // prender o apagar otra integración no cambia la herramienta: el pedido no lee la capa
  assert.strictEqual(ORG.cambiaHoras({ actual: { integrations: { engram: true } }, doc: { integrations: { engram: false } } }), false);
  assert.strictEqual(ORG.cambiaHoras({ actual: antes, doc: despues }), true);
  // de punta a punta: el pedido al perfil lleva el perfil sin la llave vieja y la capa con la versión nueva
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  let ado, r, dir;
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'perfil' });
    ado.st.politicas = [{ isEnabled: true, isBlocking: true, type: { displayName: 'Minimum number of reviewers' }, settings: { minimumApproverCount: 1, creatorVoteCounts: false, scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
    ({ r, dir } = await opsPorHttp({ 'team-profile.json': PERFIL_TYCON, 'team-layer.json': capa(ORG.RESPONSE_SINCE), 'team-repos.json': TR_BASE }));
    const remotos = { perfil: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'perfil', web: 'https://dev.azure.com/acme/Proy/_git/perfil' } };
    // la capa sube sólo si todas las máquinas activas tienen la versión: una al día en el buzón
    await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': opsBase() }), perfil: dir, espejo: buzonConMaquinas() }), env: { ...PERFIL_ENV, SITE_PROFILE_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { azure: ado.base } } }, async (ctx) => {
      const lead = await ctx.entrar(LEAD); const tok = await ctx.token(lead);
      const { clockify: _c, ...integSinVieja } = PERFIL_TYCON.integrations;
      const rev = (await ctx.escribir('/api/config/revisar', lead, tok, { seccion: 'integraciones', borrador: { integrations: { ...integSinVieja, timeTracking: 'clockify' } } })).json;
      assert.strictEqual(rev.ok, true, JSON.stringify(rev.problems));
      const s = (await ctx.h.pedir('/api/config', { cookie: lead })).json.secciones.find((x) => x.id === 'integraciones');
      const p = (await ctx.escribir('/api/config/proponer', lead, tok, { seccion: 'integraciones', texto: rev.texto, oid: s.oid })).json;
      assert.strictEqual(p.ok, true, JSON.stringify(p));
      const ref = ado.st.pedidos[0].sourceRefName;
      const perfil = JSON.parse(r.archivoEn(ref, 'team-profile.json'));
      assert.strictEqual(perfil.integrations.timeTracking, 'clockify');
      assert.ok(!('clockify' in perfil.integrations), 'la llave vieja salió del perfil');
      assert.strictEqual(JSON.parse(r.archivoEn(ref, 'team-layer.json')).requires.harness, `>= ${ORG.TIME_TRACKING_SINCE}`, 'y el mismo pedido sube la versión que pide el perfil');
    });
  } finally { await cerrarTodos(ado, r); }
});

test('T28 Config_NotifyChannels_NoSecrets @story-7.40 @ac-18', async () => {
  // la pantalla: el renglón «Avisos», sin declarar (Telegram, como hasta ahora), ninguno, o los canales tildados
  let p = await compacta(secHoras(INTEG));
  const avisos = () => p.renglones(p.tablas()[0]).find((r) => /Avisos/.test(p.texto(r)));
  const sel = () => p.todo(avisos()).find((n) => n.tag === 'select');
  assert.ok(avisos(), 'hay un renglón «Avisos» en Integraciones');
  assert.deepStrictEqual(sel().hijos.map((o) => o.attrs.value), ['', 'none', 'elegir']);
  assert.strictEqual(sel().value, '', 'sin la lista, «sin declarar»');
  sel().on.change({ target: { value: 'elegir' } });
  const tilde = (canal) => p.todo(p.sec('integraciones')).find((n) => n.tag === 'input' && n.attrs['data-path'] === `integrations.notify.channels.${canal}`);
  assert.deepStrictEqual(['telegram', 'slack', 'teams', 'mail'].map((c) => Boolean(tilde(c))), [true, true, true, true], 'los cuatro canales para tildar');
  tilde('slack').on.change({ target: { checked: true } });
  tilde('mail').on.change({ target: { checked: true } });
  tilde('telegram').on.change({ target: { checked: false } });
  const host = p.todo(p.sec('integraciones')).find((n) => n.tag === 'input' && n.attrs['data-path'] === 'integrations.notify.mail_host');
  const puerto = p.todo(p.sec('integraciones')).find((n) => n.tag === 'input' && n.attrs['data-path'] === 'integrations.notify.mail_port');
  assert.ok(host && puerto, 'con el correo, su servidor y su puerto');
  host.on.input({ target: { value: 'smtp.acme.example' } });
  puerto.on.input({ target: { value: '587' } });
  // ninguna credencial: la pantalla dice dónde va cada una y nunca la pide
  assert.match(p.textoDe('integraciones'), /harness\.js config set notify\.slack_webhook/);
  assert.match(p.textoDe('integraciones'), /TYCON_SLACK_WEBHOOK_URL/);
  assert.ok(!p.todo(p.sec('integraciones')).some((n) => n.tag === 'input' && /webhook|password|user|token|address|chat/i.test(String(n.attrs['data-path'] || ''))), 'nunca un campo de credencial');
  assert.deepStrictEqual((await p.revisado()).integrations.notify, { channels: ['slack', 'mail'], mail_host: 'smtp.acme.example', mail_port: 587 }, 'los canales y el servidor, en el perfil');
  // destildar el correo saca su servidor; «ninguno» es la lista vacía; «sin declarar» saca la clave
  tilde('mail').on.change({ target: { checked: false } });
  assert.deepStrictEqual((await p.revisado()).integrations.notify, { channels: ['slack'] });
  sel().on.change({ target: { value: 'none' } });
  assert.deepStrictEqual((await p.revisado()).integrations.notify, { channels: [] });
  sel().on.change({ target: { value: '' } });
  assert.ok(!('notify' in (await p.revisado()).integrations));
  // el servidor lo valida con el lector de la máquina: un canal inventado o un puerto que no es un número no pasan
  const rev = (notify) => ORG.revisar({ seccion: 'integraciones', texto: ORG.formatJson(PERFIL_TYCON), borrador: { integrations: { ...PERFIL_TYCON.integrations, notify } }, lectores: { 'harness-config': TC } });
  assert.strictEqual(rev({ channels: ['slack', 'mail'], mail_host: 'smtp.acme.example', mail_port: 587 }).ok, true);
  assert.deepStrictEqual(rev({ channels: ['paloma'] }).problems.map((x) => x.path), ['integrations.notify.channels']);
  assert.deepStrictEqual(rev({ channels: ['mail'], mail_port: 'x' }).problems.map((x) => x.path), ['integrations.notify.mail_port']);
  // la clave es de la sección: no es una hoja ajena
  assert.deepStrictEqual(ORG.hojasAjenas(ORG.seccionPorId('integraciones'), { integrations: {} }, { integrations: { notify: { channels: ['slack'] } } }), []);
});

test('T54 Config_NotifyChannels_RaisesRequires @story-7.40 @ac-18', { skip: SIN_BACKEND }, async () => {
  // la función: guardar los canales sube la capa a la versión que los lee; con la herramienta de horas, a la mayor
  const antes = { integrations: { engram: true } };
  const conAvisos = { integrations: { engram: true, notify: { channels: ['slack'] } } };
  assert.strictEqual(ORG.cambiaAvisos({ actual: antes, doc: conAvisos }), true);
  assert.strictEqual(ORG.cambiaLaCapa({ actual: { integrations: { engram: true } }, doc: { integrations: { engram: false } } }), false, 'otra integración no la toca');
  const sube = ORG.timeTrackingLayer({ layerText: JSON.stringify(capa(ORG.RESPONSE_SINCE)), actual: antes, doc: conAvisos });
  assert.strictEqual(JSON.parse(sube.contenido).requires.harness, `>= ${ORG.NOTIFY_SINCE}`);
  assert.strictEqual(ORG.NOTIFY_SINCE, '2026.10.21.52', 'la etiqueta del merge que trajo el lector de integrations.notify');
  assert.ok(ORG.versionAtLeast(ORG.NOTIFY_SINCE, ORG.TIME_TRACKING_SINCE), 'la versión que lee los avisos es posterior a la de las horas');
  const ambas = ORG.timeTrackingLayer({ layerText: JSON.stringify(capa(ORG.RESPONSE_SINCE)), actual: { integrations: { clockify: true } }, doc: { integrations: { timeTracking: 'solidtime', notify: { channels: [] } } } });
  assert.strictEqual(JSON.parse(ambas.contenido).requires.harness, `>= ${ORG.NOTIFY_SINCE}`, 'la mayor de las dos');
  assert.strictEqual(ORG.timeTrackingLayer({ layerText: JSON.stringify(capa(ORG.NOTIFY_SINCE)), actual: antes, doc: conAvisos }), null, 'ya pide lo suficiente');
  // de punta a punta: el pedido al perfil lleva los canales y la capa con la versión nueva
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  let ado, r, dir;
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'perfil' });
    ado.st.politicas = [{ isEnabled: true, isBlocking: true, type: { displayName: 'Minimum number of reviewers' }, settings: { minimumApproverCount: 1, creatorVoteCounts: false, scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
    ({ r, dir } = await opsPorHttp({ 'team-profile.json': PERFIL_TYCON, 'team-layer.json': capa(ORG.RESPONSE_SINCE), 'team-repos.json': TR_BASE }));
    const remotos = { perfil: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'perfil', web: 'https://dev.azure.com/acme/Proy/_git/perfil' } };
    // la capa sube sólo si todas las máquinas activas tienen la versión: una al día en el buzón
    await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': opsBase() }), perfil: dir, espejo: buzonConMaquinas() }), env: { ...PERFIL_ENV, SITE_PROFILE_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { azure: ado.base } } }, async (ctx) => {
      const lead = await ctx.entrar(LEAD); const tok = await ctx.token(lead);
      const rev = (await ctx.escribir('/api/config/revisar', lead, tok, { seccion: 'integraciones', borrador: { integrations: { ...PERFIL_TYCON.integrations, notify: { channels: ['slack', 'mail'], mail_host: 'smtp.acme.example' } } } })).json;
      assert.strictEqual(rev.ok, true, JSON.stringify(rev.problems));
      const s = (await ctx.h.pedir('/api/config', { cookie: lead })).json.secciones.find((x) => x.id === 'integraciones');
      const pr = (await ctx.escribir('/api/config/proponer', lead, tok, { seccion: 'integraciones', texto: rev.texto, oid: s.oid })).json;
      assert.strictEqual(pr.ok, true, JSON.stringify(pr));
      const ref = ado.st.pedidos[0].sourceRefName;
      assert.deepStrictEqual(JSON.parse(r.archivoEn(ref, 'team-profile.json')).integrations.notify, { channels: ['slack', 'mail'], mail_host: 'smtp.acme.example' });
      assert.strictEqual(JSON.parse(r.archivoEn(ref, 'team-layer.json')).requires.harness, `>= ${ORG.NOTIFY_SINCE}`, 'y el mismo pedido sube la versión que pide el perfil');
    });
  } finally { await cerrarTodos(ado, r); }
});

// ── la tanda de pantalla: el canal con campos, la lista de revisores y los mensajes que dicen «es lo normal» ──────────
const secOps = (id, borrador, extras) => ({ id, titulo: id, repo: 'operaciones', archivo: 'operations.json', estado: 'cargado', soloLectura: false, motivo: null, borrador, problems: [], avisos: [], extras });

test('Canal_SelectorYCorreo_SinEditorDeTexto — elegir el canal, el correo con sus dos campos, cambiar de canal y «ninguno»', async () => {
  const p = await compacta(secOps('canal', { notify: { channel: 'telegram' } }));
  const sel = () => p.todo(p.sec('canal')).filter((n) => n.tag === 'select' && n.attrs['data-path'] === 'notify.channel').pop();
  assert.strictEqual(sel().value, 'telegram', 'el canal guardado, elegido');
  assert.deepStrictEqual(sel().hijos.map((o) => o.attrs.value), ['', 'telegram', 'slack', 'teams', 'mail']);
  assert.ok(!p.todo(p.sec('canal')).some((n) => n.attrs['data-path'] === 'notify.mail_to'), 'sin correo, sin sus campos');
  assert.match(p.textoDe('canal'), /no van acá: son secretos/, 'dice que el destino no se pide acá');
  // el correo: aparecen remitente y destinatarios, y se guardan
  sel().on.change({ target: { value: 'mail' } }); await p.esperar();
  const campo = (k) => p.todo(p.sec('canal')).filter((n) => n.tag === 'input' && n.attrs['data-path'] === k).pop();
  campo('notify.mail_from').on.input({ target: { value: ' avisos@acme.example ' } });
  campo('notify.mail_to').on.input({ target: { value: 'ana@acme.example, beto@acme.example' } });
  assert.deepStrictEqual((await p.revisado()).notify, { channel: 'mail', mail_from: 'avisos@acme.example', mail_to: 'ana@acme.example, beto@acme.example' });
  // otro canal descarta los campos del correo; «ninguno» saca la clave entera
  sel().on.change({ target: { value: 'slack' } }); await p.esperar();
  assert.deepStrictEqual((await p.revisado()).notify, { channel: 'slack' });
  sel().on.change({ target: { value: '' } }); await p.esperar();
  assert.ok(!('notify' in (await p.revisado())), '«ninguno»: sin notify');
  assert.match(p.textoDe('canal'), /no llega a ningún lado/);
  // el texto con formato sigue, plegado, para lo que el formulario no dibuja
  assert.ok(p.todo(p.sec('canal')).some((n) => n.tag === 'details' && n.hijos[0].textContent === 'Editar como texto'));
});

test('Revisores_Lista_BuscadorSueltosYVueltaDeLaOrganizacion — buscar, los declarados que no vienen y la primera vuelta elegida', async () => {
  const ids = ['tycon-silent-failure-hunter', 'tycon-spec-first-checker', 'tycon-story-validator', 'tycon-ac-coverage-checker', 'tycon-deferral-tracker', 'tycon-dod-runtime-checker', 'tycon-e2e-realness-checker', 'tycon-plugin-security-basics', 'tycon-plugin-tests-coverage'];
  const sec = { ...secModelos({ reviewers: 'strong', reviewer: { 'acme-ya-no-esta': 'economy' } }), extras: { hoy: MOD_DEFAULTS, revisores: ids } };
  const p = await compacta(sec);
  // más de 8: buscador; lo que no coincide se esconde
  const buscar = p.todo(p.sec('modelos')).find((n) => n.tag === 'input' && n.attrs.type === 'search');
  assert.ok(buscar, 'con más de 8 revisores, el buscador');
  buscar.on.input({ target: { value: 'SILENCIO' } });
  const filas = p.tablas().filter((t) => p.clases(t).includes('revisores')).flatMap((t) => p.renglones(t));
  assert.deepStrictEqual(filas.filter((f) => !f.hidden).map((f) => f.hijos[0].hijos[0].textContent), ['Fallas que pasan en silencio']);
  buscar.on.input({ target: { value: '' } });
  assert.ok(filas.every((f) => !f.hidden), 'sin texto, todos');
  // el declarado que esta versión no trae: en su grupo, para poder sacarlo
  assert.match(p.textoDe('modelos'), /Cambiados por tu organización que esta versión no trae/);
  assert.ok(filas.some((f) => f.hijos[0].hijos[0].textContent === 'acme-ya-no-esta'));
  // la organización eligió la primera vuelta: los demás la siguen, y así lo dicen
  const sv = filas.find((f) => f.hijos[0].hijos[0].textContent === 'Que la historia esté completa antes de empezar');
  assert.match(p.texto(sv), /potente \| igual que la primera vuelta, que eligió tu organización/);
  assert.strictEqual(p.todo(sv).find((n) => n.tag === 'select').hijos[0].textContent, 'como la primera vuelta (potente)');
  // con un cambio, la lista viene abierta
  assert.strictEqual(p.todo(p.sec('modelos')).find((n) => n.tag === 'details' && /lista-revisores/.test(n.attrs.class || '')).attrs.open, 'open');
});

test('Revisores_PaqueteOArchivoIlegible_SeDice — un paquete sin lista legible y un revisor sin archivo legible no se hacen pasar por datos', async () => {
  const sec = { ...secModelos({}), extras: { hoy: MOD_DEFAULTS, revisores: [], porPaquete: [{ paquete: null, revisores: [{ id: 'tycon-story-validator', fabrica: null, ilegible: true }] }, { paquete: 'roto', ilegible: true, revisores: [] }] } };
  const p = await compacta(sec);
  const t = p.textoDe('modelos');
  assert.match(t, /no pude leer su archivo: muestro la primera vuelta/);
  assert.match(t, /Del paquete «roto» \| No pude leer la lista de revisores de este paquete/);
});

test('Pantalla_LoNormalSeDice — umbrales vacíos, paquetes sin instalar, fichas con nombre llano y pedidos que se deslizan', async () => {
  const p = await pantallaFalsa([
    { ...secOps('umbrales', {}), lector: 'thresholds' },
    { ...secOps('paquetes', { packs: { default: 'all' } }, { instalados: [], activos: [] }), repo: 'perfil' },
    secOps('fichas', {}, { fichas: [{ id: 'mutacion', pestana: 'arnes', titulo: 'Puntaje de mutación: proporción de mutantes que las pruebas matan', paraQue: 'x' }] }),
  ]);
  assert.strictEqual(p.error, null);
  assert.match(p.textoDe('umbrales'), /Todavía no hay números con límites propios: el tablero usa los de fábrica\. Es lo normal\./);
  assert.ok(!p.todo(p.sec('umbrales')).some((n) => /\bthr h\b/.test(n.attrs.class || '')), 'sin encabezados sueltos');
  assert.match(p.textoDe('paquetes'), /elijas lo que elijas, hoy no se activa ninguno/);
  assert.ok(p.todo(p.sec('paquetes')).some((n) => n.tag === 'option' && n.textContent === 'todos los instalados (hoy no hay ninguno)'));
  assert.match(p.textoDe('fichas'), /Qué tan bien detectan las pruebas un error puesto a propósito \|\s+— en el tablero: «Puntaje de mutación/);
  assert.match(ORG.pantalla(), /pantalla\.pedidosDeslizar/, 'el aviso de deslizar, en la tabla de pedidos');
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8'), /@media \(max-width:640px\)\{\.solo-celular\{display:block/, 'y sólo se ve en el celular');
});

test('T7 2.74-Lector_SiteInvitations @story-2.74 @ac-5 — cada marca de un correo de la lista, con quién y cuándo', async () => {
  const base = () => ({ version: 1, owners: { default: LEAD }, site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: ['Eva@Otra.Example'] }] } });
  const con = (inv) => { const d = base(); d.site.invitations = inv; return OPS.parse(JSON.stringify(d)); };
  const bien = con({ 'eva@otra.example': { por: LEAD, el: '2026-10-22' } });
  assert.strictEqual(bien.ok, true, `la mayúscula no es un problema: ${JSON.stringify(bien.problems)}`);
  const mal = con({ 'nadie@otra.example': { por: LEAD, el: '2026-10-22' }, 'eva@otra.example': { el: '2026-13-40' } });
  assert.strictEqual(mal.ok, false);
  const rutas = mal.problems.map((p) => p.path).sort();
  // la ruta de un campo es «site.invitations.<correo>.<campo>»: se arma por partes (escrita entera parece un correo)
  const EVA = 'site.invitations.eva@otra.example';
  assert.deepStrictEqual(rutas, [`${EVA}.el`, `${EVA}.por`, 'site.invitations.nadie@otra.example'].sort(), JSON.stringify(mal.problems));
  assert.strictEqual(con([]).ok, false, 'tiene que ser un objeto');
  // una baja normal en Personas (la persona sale de la lista) saca su marca en el mismo pedido
  const seccion = ORG.SECCIONES.find((s) => s.id === 'sitio');
  const ops = clon({ 'operations.json': (() => { const d = base(); d.site.invitations = { 'eva@otra.example': { por: LEAD, el: '2026-10-22' } }; return d; })() });
  await conPestana({ fuentes: fuentesCon({ ops }) }, async ({ entrar, token, escribir }) => {
    const lead = await entrar(LEAD);
    const tok = await token(lead);
    const r = (await escribir('/api/config/revisar', lead, tok, { seccion: seccion.id, borrador: { site: { access: [{ role: 'maintainer', emails: [LEAD] }], invitations: { 'eva@otra.example': { por: LEAD, el: '2026-10-22' } } } } })).json;
    assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
    assert.ok(!JSON.parse(r.texto).site.invitations, `la marca sale con la baja: ${r.texto}`);
  });
});

// ── las estimaciones: la sección de la configuración y la vista de Proyectos ──────────────────────────────────────
/** Los nodos de una sección ya dibujada (la última vez que se dibujó), filtrados por `pred`. */
const nodosDe = (r, id, pred) => { const caja = r.creados.filter((n) => n.attrs.id === `seccion-${id}`).pop(); const out = []; const walk = (x) => { if (pred(x)) out.push(x); (x.hijos || []).forEach(walk); }; if (caja) walk(caja); return out; };
const textoDe = (n) => { let s = n.textContent || ''; (n.hijos || []).forEach((h) => { s += ` ${textoDe(h)}`; }); return s; };

test('2.75-T23 Seccion_Estimaciones @story-2.75 @ac-20 — la sección con la unidad, las horas por día y por punto; sin la clave, horas', async () => {
  // 🔴 rojo: la sección no existe, no trae sus tres campos, o sin la clave no dice que la unidad es horas.
  const s = ORG.seccionPorId('estimaciones');
  assert.ok(s, 'hay una sección de las estimaciones');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['team-repos.json', 'perfil', 'team-repos.js', ['estimates'], 'repos']);
  const hoy = { unit: 'hours', hours_per_day: 8, hours_per_point: null };
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('estimaciones', { repo: 'perfil', borrador: {}, extras: { hoy } })] });
  assert.strictEqual(r.panelDe('seccion-estimaciones').attrs.id, 'pestana-modelos', 'en «Modelos y topes»');
  const unidad = nodosDe(r, 'estimaciones', (n) => n.tag === 'select' && n.attrs['data-path'] === 'estimates.unit');
  assert.strictEqual(unidad.length, 1, 'el selector de la unidad');
  assert.deepStrictEqual(unidad[0].hijos.map((o) => o.attrs.value), ['', 'hours', 'days', 'points']);
  assert.match(unidad[0].hijos[0].textContent, /horas/i, 'vacío dice que la unidad es horas');
  for (const p of ['estimates.hours_per_day', 'estimates.hours_per_point']) assert.strictEqual(nodosDe(r, 'estimaciones', (n) => n.tag === 'input' && n.attrs['data-path'] === p).length, 1, p);
  // la unidad que leen hoy las máquinas, del árbol que corre
  assert.match(textoDe(r.creados.filter((n) => n.attrs.id === 'seccion-estimaciones').pop()), /Hoy: horas · 8 h por día/);
  // y de dónde sale: el team-repos.json del árbol, o los valores de fábrica sin él
  const arbol = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-275-t23-'));
  try {
    assert.deepStrictEqual(ORG.estimacionesDeHoy(arbol).hoy, hoy, 'sin archivo, los de fábrica');
    fs.writeFileSync(path.join(arbol, 'team-repos.json'), JSON.stringify({ ...TR_BASE, estimates: { unit: 'points', hours_per_point: 6 } }));
    assert.deepStrictEqual(ORG.estimacionesDeHoy(arbol).hoy, { unit: 'points', hours_per_day: 8, hours_per_point: 6 });
    fs.writeFileSync(path.join(arbol, 'team-repos.json'), '{ roto');
    const roto = ORG.estimacionesDeHoy(arbol);
    assert.strictEqual(roto.hoy, null);
    assert.ok(roto.motivo, 'ilegible: el motivo, nunca los de fábrica callados');
  } finally { fs.rmSync(arbol, { recursive: true, force: true }); }
});

test('2.75-T24 Seccion_ProponeYFrena @story-2.75 @ac-21 — elegir puntos lo propone; 30 horas por día frena con el mensaje del lector', async () => {
  // 🔴 rojo: el selector no escribe la clave, o un valor fuera de rango se propone igual.
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('estimaciones', { repo: 'perfil', borrador: {} })] });
  nodosDe(r, 'estimaciones', (n) => n.tag === 'select' && n.attrs['data-path'] === 'estimates.unit')[0].on.change({ target: { value: 'points' } });
  nodosDe(r, 'estimaciones', (n) => n.tag === 'input' && n.attrs['data-path'] === 'estimates.hours_per_point').pop().on.input({ target: { value: '6' } });
  nodosDe(r, 'estimaciones', (n) => n.tag === 'button' && n.textContent === 'Revisar cambios').pop().on.click();
  for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x));
  const borrador = r.llamadas.filter((l) => /revisar/.test(l.ruta)).pop().cuerpo.borrador;
  assert.deepStrictEqual(borrador.estimates, { unit: 'points', hours_per_point: 6 });
  const rev = (estimates) => ORG.revisar({ seccion: 'estimaciones', texto: ORG.formatJson(TR_BASE), borrador: { estimates }, lectores: { 'team-repos.js': TR } });
  const bien = rev(borrador.estimates);
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.deepStrictEqual(JSON.parse(bien.texto), { ...TR_BASE, estimates: { unit: 'points', hours_per_point: 6 } }, 'el resto del archivo igual');
  const malo = rev({ hours_per_day: 30 });
  assert.strictEqual(malo.ok, false);
  assert.deepStrictEqual(malo.problems.map((p) => p.path), ['estimates.hours_per_day']);
  assert.match(malo.problems[0].message, /de 1 a 24/);
  for (const [estimates, ruta] of [[{ unit: 'weeks' }, 'estimates.unit'], [{ unit: 'points', hours_per_point: 0 }, 'estimates.hours_per_point']]) {
    const otro = rev(estimates);
    assert.strictEqual(otro.ok, false, JSON.stringify(estimates));
    assert.deepStrictEqual(otro.problems.map((p) => p.path), [ruta]);
  }
  // vaciar todo saca la clave: no se propone un «{}»
  const vacio = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('estimaciones', { repo: 'perfil', borrador: { estimates: { unit: 'days' } } })] });
  nodosDe(vacio, 'estimaciones', (n) => n.tag === 'select' && n.attrs['data-path'] === 'estimates.unit')[0].on.change({ target: { value: '' } });
  nodosDe(vacio, 'estimaciones', (n) => n.tag === 'button' && n.textContent === 'Revisar cambios').pop().on.click();
  for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x));
  assert.strictEqual(vacio.llamadas.filter((l) => /revisar/.test(l.ruta)).pop().cuerpo.borrador.estimates, undefined);
});

test('2.75-T25 Estimates_PideSuVersion @story-2.75 @ac-22 — con la clave, el perfil pide ESTIMATES_SINCE; sin ella, la de hoy', () => {
  // 🔴 rojo: una máquina con el lector anterior vería una clave desconocida y descartaría la capa entera.
  assert.ok(ORG.ESTIMATES_SINCE && ORG.versionAtLeast(ORG.ESTIMATES_SINCE, ORG.MODEL_PROVIDERS_SINCE) && ORG.ESTIMATES_SINCE !== ORG.MODEL_PROVIDERS_SINCE);
  const con = ORG.versionQuePide({ ...TR_BASE, estimates: { unit: 'days' } });
  assert.strictEqual(con.version, ORG.ESTIMATES_SINCE);
  assert.ok(con.claves.includes('estimates'));
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE }).version, ORG.TEAM_REPOS_SINCE, 'sin la clave, la de siempre');
  assert.match(String(ORG.profileGateProblem(JSON.stringify(capa(ORG.MODEL_PROVIDERS_SINCE)), { ...TR_BASE, estimates: { unit: 'days' } })), new RegExp(ORG.ESTIMATES_SINCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('2.75-T26 Textos_EnEsYEn @story-2.75 @ac-26 — los textos de la sección y de la vista existen en castellano y en inglés', () => {
  // 🔴 rojo: un texto nuevo sólo en castellano, o una clave que el código usa y no existe.
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const usadas = new Set();
  for (const f of [path.join('scripts', 'lib', 'org-config.js'), path.join('scripts', 'site', 'views.js')]) {
    for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/'((?:pantalla|proyectos|org)\.(?:est|para\.estimaciones|unidad|horasPor)[A-Za-z0-9.]*)'/g)) usadas.add(m[1]);
  }
  for (const k of ['pantalla.estimaciones', 'pantalla.para.estimaciones', 'pantalla.unidadDeLasEstimaciones', 'pantalla.horasPorDia', 'pantalla.horasPorPunto', 'proyectos.estimaciones', 'proyectos.est.sinEstimaciones']) {
    // la ayuda «Para qué» se arma con el id de la sección ('para.' + s.id): no aparece literal en el código
    assert.ok(usadas.has(k) || k === 'pantalla.para.estimaciones', `el código usa ${k}`);
  }
  assert.ok(usadas.size >= 12, `pocas claves encontradas: ${[...usadas].join(', ')}`);
  for (const k of [...usadas, 'pantalla.para.estimaciones']) assert.ok(TEXTOS[k] && TEXTOS[k].es && TEXTOS[k].en, `falta ${k} en los dos idiomas`);
});

test('2.75-T27 Proyectos_PorEpicaYProducto @story-2.75 @ac-23 @ac-25 — una fila por repo y épica, la suma del producto y la marca con su cifra', () => {
  // 🔴 rojo: dos repos con el mismo id de épica se mezclan, la suma no suma todas las filas, o la marca no dice por cuánto.
  const views = require(path.join(ROOT, 'scripts', 'site', 'views.js'));
  const est = (o) => ({ rango: null, unidad: 'hours', suma_plan: null, suma_vigente: null, dentro: null, fuera: null, por: null, sumas_por_unidad: null, motivo: null, en_horas: null, real: { cerrada: false, suma: null, faltan: 0, motivo: null }, ...o });
  const foto = (repo, epicas) => ({ proyecto: 'Proy', repo, fecha: '2026-10-23', vieja: false, stories: [], epicas, estimaciones: { estado: 'medido', motivo: null, ilegibles: 0, unidad: 'hours' } });
  const modelo = {
    productos: [{ producto: 'Producto P', proyectos: ['Proy'], rutas: [] }],
    productosFuente: { estado: 'medido' },
    proyectos: { estado: 'medido', lista: [
      foto('RepoA', [{ id: '3', titulo: 'La épica de A', estimacion: est({ rango: { min: 40, max: 60, unidad: 'hours' }, suma_plan: 80, suma_vigente: 85, dentro: false, fuera: 'encima', por: 25, en_horas: { min: 40, max: 60, plan: 80, vigente: 85 }, real: { cerrada: false, suma: null, faltan: 1, motivo: 'abierta' } }) }]),
      foto('RepoB', [{ id: '3', titulo: 'La épica de B', estimacion: est({ rango: { min: 10, max: 20, unidad: 'hours' }, suma_plan: 15, suma_vigente: 15, dentro: true, por: 0, en_horas: { min: 10, max: 20, plan: 15, vigente: 15 }, real: { cerrada: true, suma: 12, faltan: 0, motivo: null } }) }]),
    ] },
  };
  const html = views.paginaProyectos({ modelo, quien: { rol: 'maintainer', email: 'lider@acme.example' }, pestanas: [], ahora: Date.parse('2026-10-23T12:00:00Z') });
  const seccion = html.slice(html.indexOf('id="estimaciones"'));
  assert.ok(html.includes('id="estimaciones"'), 'la sección de las estimaciones');
  const filas = seccion.split('<tr').slice(1);
  const fA = filas.find((f) => f.includes('RepoA')); const fB = filas.find((f) => f.includes('RepoB'));
  assert.ok(fA && fB, 'una fila por repo: las dos «épica 3» no se mezclan');
  for (const c of ['40–60 h', '80 h', '85 h']) assert.ok(fA.includes(c), `RepoA trae ${c}`);
  assert.match(fA, /encima por 25 h/);
  assert.ok(fB.includes('10–20 h') && fB.includes('12 h'), 'RepoB: el rango y lo real');
  assert.doesNotMatch(fB, /encima|debajo/, 'dentro del rango: sin marca');
  const total = filas.find((f) => /Total del producto/.test(f));
  assert.ok(total && total.includes('100 h') && total.includes('50–80 h'), `la suma del producto suma todas las filas: ${total}`);
  assert.match(total, /12 h \(parcial: alguna épica sigue abierta\)/, 'lo real del producto, con una épica abierta, dice que es parcial y por qué');
  // en inglés, los mismos números
  const en = views.paginaProyectos({ modelo, quien: { rol: 'maintainer', email: 'lider@acme.example' }, pestanas: [], ahora: Date.parse('2026-10-23T12:00:00Z'), idioma: 'en' });
  assert.match(en, /above by 25 h/);
  // debajo del rango; una épica sólo estimada (rango sin historias); y unidades que no pasan a horas: sumas por unidad
  const otro = { ...modelo, proyectos: { estado: 'medido', lista: [
    foto('RepoA', [{ id: '4', titulo: null, estimacion: est({ rango: { min: 10, max: 20, unidad: 'days' }, unidad: 'days', suma_plan: 6, suma_vigente: 7, dentro: false, fuera: 'debajo', por: 3 }) },
      { id: '5', titulo: null, estimacion: est({ rango: { min: 30, max: 40, unidad: 'points' }, unidad: 'points', suma_vigente: null }) }]),
  ] } };
  const h2 = views.paginaProyectos({ modelo: otro, quien: { rol: 'maintainer', email: 'lider@acme.example' }, pestanas: [], ahora: Date.parse('2026-10-23T12:00:00Z') });
  const s2 = h2.slice(h2.indexOf('id="estimaciones"'));
  assert.match(s2, /debajo por 3 días/);
  assert.match(s2, /30–40 pts/, 'la épica sólo estimada tiene su fila, con el rango');
  assert.match(s2, /sin tasa a horas, por unidad: 7 días/, 'sin tasa no se inventa un total en horas');
});

// ── los pedidos de trabajo: a dónde van los pedidos de la noche ──────────────────────────────────────────────────────
// T71-T75 sobre la pantalla de mentira y el lector; T76 en un navegador de verdad, contra el sitio entero

const DESTINO = { org: 'acme', project: 'Operaciones' };
/** La sección de los pedidos con `work_items` como borrador, sobre la pantalla de mentira. */
async function seccionPedidos(work_items, { respuestas = {}, problems = [], idioma } = {}) {
  const sec = SEC('pedidos', { titulo: 'Pedidos de trabajo', borrador: work_items === undefined ? {} : { work_items: JSON.parse(JSON.stringify(work_items)) }, problems });
  if (idioma) {
    const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), sec], idioma, hash: '#seccion-pedidos' });
    const caja = r.creados.filter((n) => n.attrs.id === 'seccion-pedidos').pop();
    const nodos = []; const walk = (x) => { nodos.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
    return { texto: nodos.map((n) => n.textContent || '').join(' | '), nodos };
  }
  const p = await pantallaFalsa([sec], respuestas);
  const nodos = () => p.todo(p.sec('pedidos'));
  const en = (ruta) => nodos().filter((n) => n.attrs['data-path'] === ruta).pop();
  const revisado = async () => { await p.click('Revisar cambios', 'pedidos'); return p.pedidos.filter((x) => x.ruta === '/api/config/revisar').pop().cuerpo.borrador.work_items; };
  return { ...p, nodos, en, revisado };
}

// T71 Config_Pedidos_OrganizacionYProyecto_SeEditanYSeProponen @story-4.11 @ac-43
// 🔴 Falla con: la sección sin organización ni proyecto, debajo del tipo, que lo escrito no viaje al revisar, que revisar
//    toque otra parte de operations.json, o que el sitio no los lleve por el camino de siempre hasta «Proponer».
test('T71 Config_Pedidos_OrganizacionYProyecto_SeEditanYSeProponen @story-4.11 @ac-43', async () => {
  assert.strictEqual(ORG.seccionPorId('pedidos').titulo, 'Pedidos de trabajo');
  const t = await seccionPedidos({ type: 'Bug' });
  assert.strictEqual(t.error, null);
  const orden = t.nodos().filter((n) => ['work_items.org', 'work_items.project', 'work_items.type'].includes(n.attrs['data-path']) && (n.tag === 'input' || n.tag === 'select')).map((n) => n.attrs['data-path']);
  assert.deepStrictEqual(orden, ['work_items.org', 'work_items.project', 'work_items.type'], 'organización y proyecto, arriba del tipo');
  t.en('work_items.org').on.input({ target: { value: 'acme' } });
  t.en('work_items.project').on.input({ target: { value: 'Operaciones' } });
  assert.deepStrictEqual(await t.revisado(), { type: 'Bug', ...DESTINO });
  // vaciar los dos los saca del borrador: no se propone un texto vacío
  t.en('work_items.org').on.input({ target: { value: '' } });
  t.en('work_items.project').on.input({ target: { value: ' ' } });
  assert.deepStrictEqual(await t.revisado(), { type: 'Bug' });
  // el lector: sólo work_items cambia
  const base = opsBase({ owners: { default: LEAD, by_project: { 'acme/Pagos': 'pagos@acme.example' } } });
  const bien = ORG.revisar({ seccion: 'pedidos', texto: ORG.formatJson(base), borrador: { work_items: { ...DESTINO } }, lectores: { 'operations-config.js': OPS } });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.strictEqual(bien.texto, ORG.formatJson({ ...base, work_items: DESTINO }));
  // en el sitio: la sección llega con los dos y el camino de siempre los lleva hasta «Proponer»
  const ops = clon({ 'operations.json': { ...base, work_items: { type: 'Bug', ...DESTINO } } });
  await conPestana({ fuentes: fuentesCon({ ops }) }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD); const tok = await token(lead);
    const s = (await h.pedir('/api/config', { cookie: lead })).json.secciones.find((x) => x.id === 'pedidos');
    assert.deepStrictEqual(s.borrador.work_items, { type: 'Bug', ...DESTINO });
    const ok = (await escribir('/api/config/revisar', lead, tok, { seccion: 'pedidos', borrador: { work_items: { type: 'Bug', org: 'acme', project: 'Soporte' } } })).json;
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.problems));
    assert.deepStrictEqual(JSON.parse(ok.texto), { ...base, work_items: { type: 'Bug', org: 'acme', project: 'Soporte' } });
    const pr = (await escribir('/api/config/proponer', lead, tok, { seccion: 'pedidos', texto: ok.texto, oid: s.oid })).json;
    assert.match(pr.message, /sin identidad de escritura/);
  });
});

// T72 Config_Pedidos_TiposDelProyectoElegido @story-4.11 @ac-43
// 🔴 Falla con: ofrecer los tipos de los proyectos de dependencias cuando hay un proyecto elegido, no volver a leer al
//    cambiar de proyecto, o perder la lectura de siempre sin proyecto.
test('T72 Config_Pedidos_TiposDelProyectoElegido @story-4.11 @ac-43', async () => {
  const listas = { '/api/config/tipos-de-pedido': () => ({ ok: true, tipos: ['Bug', 'Task'] }), '/api/config/campos-de-pedido': () => ({ ok: true, proyecto: 'Operaciones', campos: [] }) };
  const con = await seccionPedidos({ type: 'Task', ...DESTINO }, { respuestas: listas });
  assert.deepStrictEqual(con.pedidos.filter((x) => x.ruta === '/api/config/tipos-de-pedido').map((x) => x.cuerpo), [DESTINO], 'los tipos del proyecto elegido');
  assert.deepStrictEqual(con.pedidos.filter((x) => x.ruta === '/api/config/campos-de-pedido').map((x) => x.cuerpo), [{ tipo: 'Task', ...DESTINO }]);
  con.en('work_items.project').on.input({ target: { value: 'Soporte' } });
  con.en('work_items.project').on.change({ target: { value: 'Soporte' } });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(con.pedidos.filter((x) => x.ruta === '/api/config/tipos-de-pedido').map((x) => x.cuerpo).pop(), { org: 'acme', project: 'Soporte' }, 'otro proyecto, otra lectura');
  const sin = await seccionPedidos({ type: 'Bug' }, { respuestas: listas });
  assert.deepStrictEqual(sin.pedidos.filter((x) => x.ruta === '/api/config/tipos-de-pedido').map((x) => x.cuerpo), [{}], 'sin proyecto, los de dependencias, como antes');
  // el sitio: con organización y proyecto pregunta a ese proyecto y a ningún otro
  const urls = [];
  const fetch = async (url) => { urls.push(String(url)); return new Response(JSON.stringify(/HiddenCategory/.test(String(url)) ? { workItemTypes: [] } : { value: [{ name: 'Task' }, { name: 'Bug' }] }), { status: 200 }); };
  const ops = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': { azure: { org: 'https://dev.azure.com/acme' }, repos: [{ producto: 'Ventas', ado: 'Ventas/Front', activo: true }] } });
  await conPestana({ fuentes: fuentesCon({ ops }), env: { SITE_PIPELINES_TOKEN: 'pip' }, opciones: { fetch, urlBase: { azure: 'http://az.example' } } }, async ({ entrar, token, escribir }) => {
    const lead = await entrar(LEAD); const tok = await token(lead);
    const r = (await escribir('/api/config/tipos-de-pedido', lead, tok, DESTINO)).json;
    assert.deepStrictEqual([r.ok, r.tipos], [true, ['Bug', 'Task']], JSON.stringify(r));
    assert.ok(urls.length && urls.every((u) => u.startsWith('http://az.example/acme/Operaciones/')), urls.join('\n'));
    urls.length = 0;
    const d = (await escribir('/api/config/tipos-de-pedido', lead, tok, {})).json;
    assert.strictEqual(d.ok, true, JSON.stringify(d));
    assert.ok(urls.every((u) => u.startsWith('http://az.example/acme/Ventas/')), 'sin proyecto, los de los productos');
    const malo = (await escribir('/api/config/tipos-de-pedido', lead, tok, { org: 'acme', project: '../x' })).json;
    assert.strictEqual(malo.ok, false, 'un proyecto sin forma no se pregunta');
  });
});

// T73 Config_Pedidos_SinDestino_DiceQueLaNocheNoPide @story-4.11 @ac-43
// 🔴 Falla con: callar que falta el destino, decir sólo «falta» sin cuál, o avisar cuando están los dos.
test('T73 Config_Pedidos_SinDestino_DiceQueLaNocheNoPide @story-4.11 @ac-43', async () => {
  for (const [wi, frase] of [[undefined, /Falta la organización y el proyecto/], [{ type: 'Bug' }, /Falta la organización y el proyecto/],
    [{ project: 'Operaciones' }, /Falta la organización:/], [{ org: 'acme' }, /Falta el proyecto:/]]) {
    const t = await seccionPedidos(wi);
    const aviso = t.en('work_items.destino');
    assert.ok(aviso, `${JSON.stringify(wi)}: el aviso del destino`);
    assert.match(aviso.textContent, frase, JSON.stringify(wi));
    assert.match(aviso.textContent, /el vigilante no van a pedir trabajo \(las vulnerabilidades sí/, JSON.stringify(wi));
  }
  assert.strictEqual((await seccionPedidos(DESTINO)).en('work_items.destino'), undefined, 'con los dos, ningún aviso');
  const en = await seccionPedidos({ org: 'acme' }, { idioma: 'en' });
  assert.match(en.texto, /The project is missing: the run review and the watcher will not request work/);
});

// T74 Config_Pedidos_FijosYGravedad_SoloVulnerabilidades @story-4.11 @ac-43
// 🔴 Falla con: que los campos fijos o la tabla por gravedad no digan que sólo valen para las vulnerabilidades (decisión
//    21), en castellano o en inglés.
test('T74 Config_Pedidos_FijosYGravedad_SoloVulnerabilidades @story-4.11 @ac-43', async () => {
  for (const [idioma, frase] of [['es', /sólo para las vulnerabilidades/], ['en', /vulnerabilities only/]]) {
    const { nodos } = await seccionPedidos(WI_RIESGO, { idioma });
    const marcas = nodos.filter((n) => n.attrs && n.attrs['data-path'] === 'work_items.solo-vulnerabilidades');
    assert.strictEqual(marcas.length, 2, `${idioma}: una marca en los campos fijos y otra en la tabla`);
    for (const m of marcas) assert.match(m.textContent, frase, idioma);
  }
});

// T75 Config_Pedidos_ValorInvalido_ProblemaDelLector @story-4.11 @ac-43
// 🔴 Falla con: que una organización o un proyecto sin forma pase, o que su problema no se vea junto a su campo.
test('T75 Config_Pedidos_ValorInvalido_ProblemaDelLector @story-4.11 @ac-43', async () => {
  const base = opsBase();
  const rev = (work_items) => ORG.revisar({ seccion: 'pedidos', texto: ORG.formatJson(base), borrador: { work_items }, lectores: { 'operations-config.js': OPS } });
  for (const [wi, ruta] of [[{ org: 'ac me/../x', project: 'Operaciones' }, 'work_items.org'], [{ org: 'acme', project: 'Ops; rm -rf' }, 'work_items.project'], [{ org: 7, project: 'Ops' }, 'work_items.org']]) {
    const malo = rev(wi);
    assert.strictEqual(malo.ok, false, JSON.stringify(wi));
    assert.ok(malo.problems.some((p) => p.path === ruta), `${JSON.stringify(wi)} → ${ruta}: ${JSON.stringify(malo.problems)}`);
  }
  const problems = [{ path: 'work_items.project', message: 'tiene que ser el nombre de un proyecto (letras, números, espacios, «.», «-», «_»)' }];
  const t = await seccionPedidos({ org: 'acme', project: 'Ops; rm' }, { problems });
  assert.ok(t.textoDe('pedidos').includes(problems[0].message), 'el problema del lector se ve');
  assert.strictEqual(t.en('work_items.project').attrs.class, 'bad', 'marcado en su campo');
  assert.notStrictEqual(t.en('work_items.org').attrs.class, 'bad', 'la organización, no');
});

// T76 Config_Pedidos_EnNavegadorReal @story-4.11 @ac-43
// En un navegador de verdad, contra el sitio entero, el GitHub de juguete y el repo de operaciones por HTTP. Playwright no
// es una dependencia del arnés: se usa su versión fija (scripts/lib/pinned-playwright.js), nunca la que haya entre los
// módulos de node; sin ella se saltea con constancia, salvo con la llave exigente (E2E_REQUIRED=1), que lo hace fallar.
// 🔴 Falla con: que la organización y el proyecto no se puedan cargar en la pantalla, que la propuesta no los lleve, o que
//    la prueba se saltee sin navegador con la llave exigente prendida.
const PINNED_PW = require('../lib/pinned-playwright.js');
const PLAYWRIGHT = PINNED_PW.load();
const SIN_NAVEGADOR = process.env.E2E_REQUIRED === '1' ? false
  : (!PLAYWRIGHT && PINNED_PW.locate().why) || SIN_BACKEND;
test('T76 Config_Pedidos_EnNavegadorReal @story-4.11 @ac-43', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  assert.ok(!SIN_BACKEND, `con la llave exigente prendida: ${SIN_BACKEND}`);
  const { arrancarGithubFalso } = require('./lib/fake-github-api.js');
  let gh, r, dir;
  const remotos = { operaciones: { platform: 'github', org: 'acme', repo: 'ops', web: 'https://github.example/acme/ops' } };
  try {
    gh = await arrancarGithubFalso({ owner: 'acme', repo: 'ops' });
    gh.st.proteccion = { required_pull_request_reviews: { required_approving_review_count: 1 } };
    ({ r, dir } = await opsPorHttp({ 'operations.json': opsBase({ work_items: { type: 'Bug' } }) }));
    await conPestana({ fuentes: fuentesCon({ ops: dir }), env: { SITE_OPERATIONS_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { github: gh.base } } }, async ({ h, entrar }) => {
      const lead = await entrar(LEAD);
      const navegador = await PLAYWRIGHT.chromium.launch();
      try {
        const ctx = await navegador.newContext();
        await ctx.setExtraHTTPHeaders({ cookie: lead });
        const page = await ctx.newPage();
        await page.route('**/api/config/**', async (rt) => rt.fulfill({ response: await rt.fetch({ headers: { ...rt.request().headers(), cookie: lead, origin: 'http://127.0.0.1' } }) }));
        await page.goto(`${h.base}/configuracion#seccion-pedidos`);
        const sec = page.locator('#seccion-pedidos');
        await sec.getByText(/Falta la organización y el proyecto/).waitFor({ timeout: 20000 })
          .catch(async (e) => { throw new Error(`${e.message}\nla sección dice: ${await sec.innerText().catch(() => '(no está)')}`); });
        await sec.getByLabel('Organización', { exact: true }).fill('acme');
        await sec.getByLabel('Proyecto', { exact: true }).fill('Operaciones');
        await sec.getByRole('button', { name: 'Revisar cambios' }).click();
        await sec.getByRole('button', { name: 'Proponer el cambio' }).click();
        await sec.getByRole('button', { name: 'Confirmar y proponer' }).click();
        await sec.getByRole('link', { name: 'Ver el pull request' }).waitFor({ timeout: 20000 })
          .catch(async (e) => { throw new Error(`${e.message}\nla sección dice: ${await sec.innerText()}`); });
        assert.strictEqual(gh.st.pedidos.length, 1, 'se abrió un pedido');
        const rama = r.empujes.at(-1).ref.replace('refs/heads/', '');
        assert.deepStrictEqual(JSON.parse(r.archivoEn(rama, 'operations.json')).work_items, { type: 'Bug', ...DESTINO }, 'la propuesta lleva los dos');
      } finally { await navegador.close(); }
    });
  } finally { await cerrarTodos(r, gh); }
});

// ── E1-E3: en un navegador de verdad, contra el sitio entero ───────────────────────────────────────────────────────────
// Las capturas quedan en TYCON_E2E_CAPTURE (la carpeta de evidencia de la historia) o en una carpeta temporal.
const capturas8203 = () => { const d = process.env.TYCON_E2E_CAPTURE || tmp('capturas-8203-'); fs.mkdirSync(d, { recursive: true }); return d; };
/** Un navegador con la sesión de quien mantiene; `alPedir(ruta, rt)` puede contestar una ruta de la API (si no, la contesta el sitio). */
async function navegadorConSesion(h, lead, { ancho = 1280, alPedir = null } = {}, fn) {
  const navegador = await PLAYWRIGHT.chromium.launch();
  try {
    const ctx = await navegador.newContext({ viewport: { width: ancho, height: 900 } });
    await ctx.setExtraHTTPHeaders({ cookie: lead });
    const page = await ctx.newPage();
    await page.route('**/api/config**', async (rt) => {
      if (alPedir && await alPedir(new URL(rt.request().url()).pathname, rt)) return;
      await rt.fulfill({ response: await rt.fetch({ headers: { ...rt.request().headers(), cookie: lead, origin: 'http://127.0.0.1' } }) });
    });
    await fn(page);
  } finally { await navegador.close(); }
}
const textoDeSeccion = async (sec) => sec.innerText().catch(() => '(no está)');

// E1 E2E_Sitio_RevisarCambiosDiceRevisando @story-8.203 @ac-1 @ac-2 @ac-3
// 🔴 Falla con: un «Revisar cambios» que no se apaga ni dice «Revisando…» mientras el servidor tarda, que no dice el
//    motivo cuando falla, o que queda apagado después.
test('E1 E2E_Sitio_RevisarCambiosDiceRevisando @story-8.203 @ac-1 @ac-2 @ac-3 — el servidor tarda 3 s y falla: «Revisando…» apagado, el motivo y habilitado otra vez', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  const fuentes = fuentesCon({ ops: clon({ 'operations.json': opsBase() }) });
  await conPestana({ fuentes }, async ({ h, entrar }) => {
    const lead = await entrar(LEAD);
    // «Revisar» tarda 3 s y contesta un error del servidor; el resto de la API, el sitio de verdad
    const alPedir = async (ruta, rt) => {
      if (ruta !== '/api/config/revisar') return false;
      await new Promise((r) => setTimeout(r, 3000));
      await rt.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, message: 'el lector se cayó a propósito' }) });
      return true;
    };
    await navegadorConSesion(h, lead, { alPedir }, async (page) => {
      await page.goto(`${h.base}/configuracion#seccion-responsables`);
      const sec = page.locator('#seccion-responsables');
      await sec.getByRole('button', { name: 'Revisar cambios' }).click({ timeout: 20000 });
      const ocupado = sec.locator('button[aria-busy="true"]');
      await ocupado.waitFor({ timeout: 1000 });
      assert.strictEqual((await ocupado.textContent()).trim(), 'Revisando…');
      assert.ok(await ocupado.isDisabled(), 'apagado mientras trabaja');
      await page.screenshot({ path: path.join(capturas8203(), 'e1-revisando.png') });
      await sec.getByText('el lector se cayó a propósito').waitFor({ timeout: 10000 })
        .catch(async (e) => { throw new Error(`${e.message}\nla sección dice: ${await textoDeSeccion(sec)}`); });
      assert.strictEqual(await sec.locator('button[aria-busy="true"]').count(), 0);
      assert.ok(await sec.getByRole('button', { name: 'Revisar cambios' }).isEnabled(), 'habilitado otra vez');
      await page.screenshot({ path: path.join(capturas8203(), 'e1-fallo.png') });
    });
  });
});

/** El perfil del equipo servido por HTTP, con Azure DevOps de juguete que pide un revisor, y el buzón con dos máquinas. */
async function conPerfilEscribible(archivos, fn) {
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  let ado; let r; let dir;
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'perfil' });
    ado.st.politicas = [{ isEnabled: true, isBlocking: true, type: { displayName: 'Minimum number of reviewers' }, settings: { minimumApproverCount: 1, creatorVoteCounts: false, scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
    ({ r, dir } = await opsPorHttp(archivos));
    const remotos = { perfil: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'perfil', web: 'https://dev.azure.com/acme/Proy/_git/perfil' } };
    const espejo = buzonConMaquinas({ 'mac-1': '2026.11.03.40', 'mac-2': '2026.11.03.40' });
    await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': opsBase() }), perfil: dir, espejo }), env: { ...PERFIL_ENV, SITE_PROFILE_WRITE_TOKEN: ESCRITURA }, opciones: { remotos, urlBase: { azure: ado.base } } }, async (ctx) => fn({ ...ctx, ado, r }));
  } finally { await cerrarTodos(ado, r); }
}

// E2 E2E_Sitio_ProponerSubeLaCapa @story-8.203 @ac-12
// 🔴 Falla con: un cambio de los nombres de las sesiones que frena por la versión aunque las dos máquinas activas la
//    tienen, que no avisa antes de confirmar, o un pedido que no trae team-layer.json con la versión nueva.
test('E2 E2E_Sitio_ProponerSubeLaCapa @story-8.203 @ac-12 — los nombres de las sesiones: el aviso de la versión y el pedido con los dos archivos', { skip: SIN_NAVEGADOR, timeout: 180000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  await conPerfilEscribible({ 'team-profile.json': PERFIL_TYCON, 'team-layer.json': capa(ORG.RESPONSE_SINCE), 'team-repos.json': TR_BASE }, async ({ h, entrar, ado, r }) => {
    const lead = await entrar(LEAD);
    await navegadorConSesion(h, lead, {}, async (page) => {
      await page.goto(`${h.base}/configuracion#seccion-coordinacion`);
      const sec = page.locator('#seccion-coordinacion');
      await sec.locator('select[data-path="coordination.session_names"]').selectOption('rivers', { timeout: 20000 });
      await sec.getByRole('button', { name: 'Revisar cambios' }).click();
      const aviso = `El pull request también pide el arnés ${ORG.SESSION_NAMES_SINCE}, por coordination.session_names: las máquinas activas (2) ya lo tienen.`;
      await sec.getByText(aviso).waitFor({ timeout: 20000 })
        .catch(async (e) => { throw new Error(`${e.message}\nla sección dice: ${await textoDeSeccion(sec)}`); });
      await page.screenshot({ path: path.join(capturas8203(), 'e2-aviso-de-la-version.png') });
      await sec.getByRole('button', { name: 'Proponer el cambio' }).click();
      await sec.getByRole('button', { name: 'Confirmar y proponer' }).click();
      await sec.getByRole('link', { name: 'Ver el pull request' }).first().waitFor({ timeout: 30000 })
        .catch(async (e) => { throw new Error(`${e.message}\nla sección dice: ${await textoDeSeccion(sec)}`); });
      await page.screenshot({ path: path.join(capturas8203(), 'e2-pedido-abierto.png') });
    });
    assert.strictEqual(ado.st.pedidos.length, 1, 'un pedido');
    const ref = ado.st.pedidos[0].sourceRefName;
    assert.strictEqual(JSON.parse(r.archivoEn(ref, 'team-profile.json')).coordination.session_names, 'rivers');
    assert.strictEqual(JSON.parse(r.archivoEn(ref, 'team-layer.json')).requires.harness, `>= ${ORG.SESSION_NAMES_SINCE}`, 'el mismo pedido sube la capa');
  });
});

// E3 E2E_Sitio_DiferenciaYBotones @story-8.203 @ac-20 @ac-23
// 🔴 Falla con: la diferencia de team-repos.json escrito en otra forma que muestra los renglones de forma, sin la marca
//    del valor o sin la línea que los cuenta; o los botones de «Máquinas con oficina» pegados a 390 px.
test('E3 E2E_Sitio_DiferenciaYBotones @story-8.203 @ac-20 @ac-23 — la diferencia corta con la marca y la línea de forma; los botones de las máquinas separados', { skip: SIN_NAVEGADOR, timeout: 180000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  const remoto = (repo) => `{ "platform": "github", "org": "acme", "repo": "${repo}" }`;
  const viejo = `{\n  "version": 1,\n  "context_notice": { "tokens": 750000 },\n  "public":      ${remoto('harness')},\n  "profile":     ${remoto('profile')},\n  "operations":  ${remoto('ops')}\n}\n`;
  const esperado = ORG.diferenciaDeJson(viejo, ORG.formatJson({ ...JSON.parse(viejo), context_notice: { tokens: 800000 } }));
  assert.ok(esperado.forma > 0);
  await conPerfilEscribible({ 'team-profile.json': PERFIL_TYCON, 'team-layer.json': capa(ORG.CONTEXT_NOTICE_SINCE), 'team-repos.json': viejo }, async ({ h, entrar }) => {
    const lead = await entrar(LEAD);
    await navegadorConSesion(h, lead, {}, async (page) => {
      await page.goto(`${h.base}/configuracion#seccion-contexto`);
      const sec = page.locator('#seccion-contexto');
      await sec.locator('input[data-path="context_notice.tokens"]').fill('800000', { timeout: 20000 });
      await sec.getByRole('button', { name: 'Revisar cambios' }).click();
      await sec.getByRole('button', { name: 'Proponer el cambio' }).click({ timeout: 20000 });
      await sec.getByText(`Además, el pull request acomoda el formato del archivo: renglones que cambian de forma, no de valor: ${esperado.forma}.`).waitFor({ timeout: 20000 })
        .catch(async (e) => { throw new Error(`${e.message}\nla sección dice: ${await textoDeSeccion(sec)}`); });
      // la pantalla se vuelve a dibujar mientras termina de cargar: se lee hasta que se asienta
      let marcas = [];
      for (let i = 0; i < 40 && JSON.stringify(marcas) !== '["75","80"]'; i += 1) { marcas = await sec.locator('.dif mark').allTextContents(); if (JSON.stringify(marcas) !== '["75","80"]') await page.waitForTimeout(250); }
      assert.deepStrictEqual(marcas, ['75', '80'], 'lo cambiado, marcado dentro del renglón');
      assert.strictEqual(await sec.locator('.dif-sale').count(), 1, 'un renglón quitado: sólo el del valor');
      await page.screenshot({ path: path.join(capturas8203(), 'e3-diferencia.png') });
    });
  });
  // los botones de «Máquinas con oficina», a lo ancho de un teléfono
  const { crearLlaves } = require(path.join(ROOT, 'scripts', 'site', 'machine-keys.js'));
  const llaves = crearLlaves({ dataDir: tmp('llaves-8203-') });
  const publicKey = Buffer.from(crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const fingerprint = crypto.createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex');
  llaves.pedir({ publicKey, fingerprint, nombre: 'pista', direccion: '10.0.0.1' });
  const conf = opsBase({ people: { machines: { 'maq-a': { person: DEV, reported_sha256: crypto.createHash('sha256').update(DEV).digest('hex'), confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } });
  conf.site = { ...conf.site, mailbox: { provider: 'azure-blob', account: 'cuentax', container: 'runs' } };
  const fuentes = fuentesCon({ ops: clon({ 'operations.json': conf }), config: conf, informados: H.informados({ 'maq-a': DEV }) });
  fuentes.huellas = () => ({ medido: true, carpetas: { 'maq-a': { huellas: [fingerprint], llena: false } } });
  await conPestana({ fuentes, opciones: { llaves } }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD);
    assert.strictEqual(JSON.parse((await escribir('/api/config/oficinas', lead, await token(lead), { accion: 'approve', fingerprint })).texto).ok, true);
    await navegadorConSesion(h, lead, { ancho: 390 }, async (page) => {
      await page.goto(`${h.base}/configuracion#seccion-personas`);
      await page.locator('#seccion-personas .tabla .acc').first().waitFor({ timeout: 20000 });
      // la pantalla se vuelve a dibujar mientras termina de cargar: la celda se busca y se mide en el mismo paso
      const medir = () => page.evaluate(() => {
        const acc = document.querySelector('#seccion-personas .tabla .acc');
        if (!acc) return [];
        acc.scrollIntoView({ block: 'center' });
        return [...acc.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return { izq: r.left, der: r.right, arriba: r.top, abajo: r.bottom }; });
      });
      let cajas = await medir();
      for (let i = 0; i < 40 && cajas.length < 2; i += 1) { await page.waitForTimeout(250); cajas = await medir(); }
      assert.ok(cajas.length >= 2, `dos o más acciones: ${cajas.length}`);
      for (let i = 1; i < cajas.length; i += 1) {
        const [a, b] = [cajas[i - 1], cajas[i]];
        const mismaFila = Math.abs(a.arriba - b.arriba) < 2;
        const separacion = mismaFila ? b.izq - a.der : b.arriba - a.abajo;
        assert.ok(separacion >= 4, `botones ${i - 1} y ${i} separados (${separacion} px, ${mismaFila ? 'en la misma fila' : 'en otra fila'})`);
      }
      await page.screenshot({ path: path.join(capturas8203(), 'e3-maquinas-telefono.png') });
    });
  });
});

// con `site.auto_apply`, el encabezado y «¿Cómo funciona?» no prometen la aprobación de otra persona; sin ella, la dicen
test('Configuracion_AplicaSolo_EncabezadoSinOtraPersona', async () => {
  // con la opción, el sitio aprueba solo cuando la política del repo lo deja; sin ella, siempre otra persona
  for (const [autoApply, dice, noDice] of [[true, /el sitio los aprueba solo, con registro de quién los pidió, cuando la política del repo lo permite/, /antes de llegar al equipo/], [false, /los aprueba otra persona antes de llegar al equipo/, /el sitio los aprueba solo/]]) {
    await conPestana({ fuentes: fuentesCon({ ops: null, config: opsBase({ site: { maintainers: [LEAD], auto_apply: autoApply } }) }) }, async ({ h, entrar }) => {
      const p = (await h.pedir('/configuracion', { cookie: await entrar(LEAD) })).texto;
      assert.match(p, dice, `auto_apply ${autoApply}: el encabezado`);
      assert.doesNotMatch(p, noDice, `auto_apply ${autoApply}`);
      const como = (/<details class="mas-info como-funciona">[\s\S]*?<\/details>/.exec(p) || [''])[0];
      assert.ok(como, '«¿Cómo funciona?» está');
      if (autoApply) assert.match(como, /un pull request que el sitio aprueba solo/);
      else assert.doesNotMatch(como, /aprueba solo/);
    });
  }
});

// ── el mismo dato dice lo mismo en Configuración ────────────────────────────────────────────────────

// T15 2.79-Versiones_AlDia_NombraLaVersionDeReferencia @story-2.79 @ac-12
// 🔴 Falla con: «al día» sin decir contra qué versión se compara.
test('T15 2.79-Versiones_AlDia_NombraLaVersionDeReferencia @story-2.79 @ac-12 — «al día: igual o más nueva que la de este sitio (X)»', () => {
  const espejo = tmp('site-config-aldia-');
  const d = path.join(espejo, 'maq-n', 'registros', 'v20261015T100000000Z');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'place.json'), JSON.stringify({ install: { version: '2026.10.16.2' } }));
  const [f] = ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.15.48', ahora: Date.parse('2026-10-16T12:00:00Z') });
  assert.strictEqual(f.estado, 'al_dia');
  assert.strictEqual(f.texto, 'al día: igual o más nueva que la de este sitio (2026.10.15.48)');
});

// T16 2.79-Versiones_MaquinaSinEjecuciones_TextoNoDiceUltimaEjecucion @story-2.79 @ac-13
// 🔴 Falla con: «la que informó con su última ejecución» para una máquina que informa sin ejecuciones.
test('T16 2.79-Versiones_MaquinaSinEjecuciones_TextoNoDiceUltimaEjecucion @story-2.79 @ac-13 — la versión es la de la subida diaria', () => {
  const { t } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.match(t('es', 'pantalla.laQueInformoCadaUna'), /última subida diaria, con o sin ejecuciones/);
  assert.doesNotMatch(t('es', 'pantalla.laQueInformoCadaUna'), /última ejecución/);
  assert.match(t('en', 'pantalla.laQueInformoCadaUna'), /latest daily upload, with or without runs/);
});

// T23 2.79-Paridad_CuentaProductosNoRepos @story-2.79 @ac-20
// 🔴 Falla con: «N productos» contando repos cuando una entrada de la lista no trae `producto`.
test('T23 2.79-Paridad_CuentaProductosNoRepos @story-2.79 @ac-20 — «repos» cuando falta el producto; con todos, el número de productos', async () => {
  const resultado = { estado: 'medido', fecha: '2026-10-16', divergencias: [], declaradas: [], vencidas: [], por_ruta: [] };
  const sinProducto = ORG.paridadPorProducto({ lista: { grupos: { web: { repos: [{ ruta: 'a/front', producto: 'A' }, { ruta: 'b/front' }] } } }, resultado, hoy: '2026-10-16' });
  assert.strictEqual(sinProducto.unidad, 'repos');
  const conProducto = ORG.paridadPorProducto({ lista: { grupos: { web: { repos: [{ ruta: 'a/front', producto: 'A' }, { ruta: 'a/back', producto: 'A' }, { ruta: 'b/front', producto: 'B' }] } } }, resultado, hoy: '2026-10-16' });
  assert.strictEqual(conProducto.unidad, 'productos');
  assert.strictEqual(conProducto.productos.length, 2, 'dos productos, no tres repos');
  const seccion = (vista) => ({ id: 'paridad', titulo: 'paridad', repo: 'operaciones', estado: 'cargado', soloLectura: false, motivo: null, borrador: {}, problems: [], avisos: [], vista });
  const p = await pantallaFalsa([seccion(sinProducto)]);
  assert.strictEqual(p.error, null);
  assert.match(p.textoDe('paridad'), /Los 2 repos coinciden con los demás/);
  assert.doesNotMatch(p.textoDe('paridad'), /productos coinciden/);
  const q = await pantallaFalsa([seccion(conProducto)]);
  assert.match(q.textoDe('paridad'), /Los 2 productos coinciden con los demás/);
});

// T25 2.79-Repos_EspacioYPorciento20_UnaFila @story-2.79 @ac-21 @ac-22
// 🔴 Falla con: el mismo repo dos veces (con espacio y con %20), o Productos sin la ruta de cada entrada ni el aviso de
//    las repetidas; o dos carpetas o dos tipos del mismo repo marcados como repetidos.
test('T25 2.79-Repos_EspacioYPorciento20_UnaFila @story-2.79 @ac-21 @ac-22 — una fila por repo; Productos con su ruta y las repetidas avisadas', async () => {
  const ops = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': { repos: [
    { producto: 'Zeta Pago', ruta: 'Zeta/Back', ado: 'Zeta Pago/back', tipo: 'nuget' },
    { producto: 'Zeta Pago', ruta: 'Zeta/Back', ado: 'Zeta%20Pago/back', tipo: 'nuget' },
    { producto: 'Zeta Pago', ruta: 'Zeta/Back', ado: 'Zeta Pago/back', tipo: 'npm' },
    { producto: 'Zeta Pago', ruta: 'Zeta/Back', ado: 'Zeta Pago/back', tipo: 'nuget', subruta: 'web' },
  ] } });
  // la sección de tecnología trae la lista de repos sólo con el repo del perfil configurado
  const perfil = clon({ 'team-repos.json': TR_BASE, 'team-layer.json': { requires: { harness: `>= ${ORG.TEAM_REPOS_SINCE}` } } });
  const remotos = { operaciones: { platform: 'azure', org: 'acme', project: 'Ops', repo: 'ops', web: 'https://dev.azure.example/acme/Ops/_git/ops' } };
  await conPestana({ fuentes: fuentesCon({ ops, perfil }), env: { SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: ['tok', 'perfil'].join('-') }, opciones: { remotos } }, async ({ h, entrar }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    const tec = r.secciones.find((s) => s.id === 'tecnologia');
    const zeta = tec.extras.repos.filter((x) => /zeta/i.test(x.project || ''));
    assert.deepStrictEqual(zeta.map((x) => `${x.project}/${x.repo}`), ['Zeta Pago/back'], 'una sola fila, sin %20');
    const prods = r.productos.filter((p) => p.producto === 'Zeta Pago');
    assert.deepStrictEqual(prods.map((p) => [p.ruta, p.repo, Boolean(p.repetida)]), [
      ['Zeta/Back', 'Zeta Pago/back', false], ['Zeta/Back', 'Zeta Pago/back', true], ['Zeta/Back', 'Zeta Pago/back', false], ['Zeta/Back', 'Zeta Pago/back', false]],
    'la segunda repite ruta, carpeta y tipo; otro tipo u otra carpeta no es repetida');
  });
  // un nombre con un «%» ilegible queda anotado una vez y en un solo renglón, aunque traiga un salto de línea
  const registro = [];
  const opsRaro = clon({ 'operations.json': opsBase(), 'scripts/nightly/dependencies/repos.json': { repos: [
    { producto: 'Raro', ruta: 'Raro/Back', ado: 'Raro%zz\nfalso: línea/back', tipo: 'npm' }] } });
  await conPestana({ fuentes: fuentesCon({ ops: opsRaro }), opciones: { log: (l) => registro.push(l) } }, async ({ h, entrar }) => {
    await h.pedir('/api/config', { cookie: await entrar(LEAD) });
    await h.pedir('/api/config', { cookie: await entrar(LEAD) });
  });
  const raros = registro.filter((l) => /trae un «%» que no se pudo leer/.test(l));
  assert.strictEqual(raros.length, 1, `una vez por nombre: ${raros.length}`);
  assert.doesNotMatch(raros[0], /[\n\r]/, 'el nombre no parte el renglón del registro');
  // en la pantalla: la ruta de cada entrada y el aviso de la repetida
  const p = await pantallaConPestanas({ secciones: [], extras: { productos: [{ producto: 'Zeta Pago', origen: 'dependencias', ruta: 'Zeta/Back', repo: 'Zeta Pago/back', activo: true, repetida: false }, { producto: 'Zeta Pago', origen: 'dependencias', ruta: 'Zeta/Back', repo: 'Zeta Pago/back', activo: true, repetida: true }] } });
  const texto = p.creados.map((n) => n.textContent || '').join(' | ');
  assert.match(texto, /Zeta\/Back/, 'la ruta de cada entrada');
  assert.match(texto, /Zeta Pago · back/, 'el repo con el mismo rótulo «producto · repo» de Proyectos y Ejecuciones');
  assert.doesNotMatch(texto, /Zeta Pago\/back/, 'sin la forma «proyecto/repo» de Azure');
  assert.match(texto, /repetida: repite ruta, carpeta y tipo de otra entrada/);
});

// T31 2.79-Umbrales_ParaQue_NoDiceSoloMirar @story-2.79 @ac-28
// 🔴 Falla con: el «Para qué» de Umbrales diciendo «Sólo se puede mirar» a quien puede cambiarlo.
test('T31 2.79-Umbrales_ParaQue_NoDiceSoloMirar @story-2.79 @ac-28 — «sólo mirar» sólo para quien no puede cambiarlo', async () => {
  const umbrales = (soloLectura) => ({ ...secOps('umbrales', { thresholds: {} }), lector: 'thresholds', soloLectura, motivo: soloLectura ? 'tu nocturno todavía no lee este archivo' : null });
  const mantiene = await pantallaFalsa([umbrales(false)]);
  assert.strictEqual(mantiene.error, null);
  assert.match(mantiene.textoDe('umbrales'), /Para qué: a partir de qué valor/);
  assert.doesNotMatch(mantiene.textoDe('umbrales'), /s[óo]lo se puede mirar|se puede mirar, pero no cambiar/i);
  const lectura = await pantallaFalsa([umbrales(true)]);
  assert.match(lectura.textoDe('umbrales'), /se puede mirar, pero no cambiar/);
});

// T32 2.79-Revisores_UnaVezPorPaqueteYDelArnesConNombre @story-2.79 @ac-29
// 🔴 Falla con: un revisor dos veces en su paquete (y contado dos veces), o uno del arnés rotulado «propio de tu organización».
test('T32 2.79-Revisores_UnaVezPorPaqueteYDelArnesConNombre @story-2.79 @ac-29 — una vez con aviso; el del arnés no es «propio»', async () => {
  const sec = { ...secModelos({}), extras: { hoy: MOD_DEFAULTS, revisores: [], porPaquete: [
    { paquete: null, revisores: [{ id: 'arnes-sin-nombre-x', fabrica: null }] },
    { paquete: 'clientes', revisores: [{ id: 'clientes-revisor', fabrica: null }, { id: 'clientes-revisor', fabrica: null }] },
  ] } };
  const p = await compacta(sec);
  const t = p.textoDe('modelos');
  assert.strictEqual((t.match(/clientes-revisor/g) || []).length, 1, 'una vez');
  assert.match(t, /el paquete lo nombra dos veces: se muestra una/);
  assert.match(t, /Ver los 2 revisores|2 revisores/, 'el total no lo cuenta dos veces');
  assert.doesNotMatch(t, /arnes-sin-nombre-x \| revisor propio de tu organización/);
  assert.match(t, /revisor del arnés \(sin nombre en castellano\)/);
});

// T33 2.79-Personas_DosFilasMismoDueno_Avisa @story-2.79 @ac-30
// 🔴 Falla con: dos correos que comparten una máquina, cada uno en su fila sin ningún aviso.
test('T33 2.79-Personas_DosFilasMismoDueno_Avisa @story-2.79 @ac-30 — dos correos que comparten máquina: pueden ser la misma persona', async () => {
  const OTRO = 'dev.b@otra.example';
  const config = opsBase({ site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV] }, { role: 'dev', emails: [OTRO] }] }, people: { machines: { 'maq-comun-12345678': { person: DEV, confirmed_by: LEAD, confirmed_on: '2026-10-10' } } } });
  const ops = clon({ 'operations.json': config });
  await conPestana({ fuentes: fuentesCon({ ops, config, informados: H.informados({ 'maq-comun-12345678': OTRO }) }) }, async ({ h, entrar }) => {
    const p = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'personas');
    const por = Object.fromEntries(p.extras.personas.map((x) => [x.correo, x]));
    assert.deepStrictEqual(por[DEV].comparteCon, [OTRO]);
    assert.deepStrictEqual(por[OTRO].comparteCon, [DEV]);
  });
  const seccion = { id: 'personas', titulo: 'personas', repo: 'operaciones', estado: 'cargado', soloLectura: false, motivo: null, problems: [], avisos: [], borrador: { people: {} },
    extras: { personas: [{ correo: DEV, sugeridos: [], caida: false, comparteCon: [OTRO] }, { correo: OTRO, sugeridos: [], caida: false, comparteCon: [DEV] }] } };
  const pa = await pantallaFalsa([seccion]);
  assert.match(pa.textoDe('personas'), /puede ser la misma persona que dev\.b@otra\.example: comparten una máquina/);
});

// T34 2.79-Umbrales_SinCorridasConError_EnElArbol @story-2.79 @ac-31
// 🔴 Falla con: el umbral retirado `corridas_con_error` todavía en la copia por defecto, el ejemplo, el mapa o su texto.
test('T34 2.79-Umbrales_SinCorridasConError_EnElArbol @story-2.79 @ac-31 — ni en el árbol ni en la lista de Umbrales', async () => {
  for (const f of ['scripts/lib/org-config.js', 'scripts/site/texts.js', 'scripts/nightly/dashboard/sources.json', 'pipelines/operations/examples/sources.json', 'scripts/tests/fixtures/runs-2.60/noche.html']) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} existe (si se mudó, la prueba se actualiza; no se saltea)`);
    const t = texto(f);
    assert.doesNotMatch(t, /corridas_con_error/, `${f} no nombra corridas_con_error`);
    assert.doesNotMatch(t, /corridasDondeUnControlEncontro/, `${f} no trae su texto`);
  }
  // la sección real de Umbrales, con un operaciones sin umbrales propios: lo que lista sale de la copia por defecto
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': opsBase() }) }) }, async ({ h, entrar }) => {
    const r = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json;
    const umbrales = r.secciones.find((s) => s.id === 'umbrales');
    assert.ok(umbrales, 'la sección de Umbrales está');
    assert.doesNotMatch(JSON.stringify(umbrales), /corridas_con_error|corridasDondeUnControlEncontro/, 'Umbrales no la lista');
  });
});

test('T48 2.79-Corridas_DatosCrudosEnLlano @story-2.79 @ac-39 — en Configuración: el estilo y el idioma vigentes, la opción y el campo sin lista, en llano', async () => {
  // 🔴 rojo: «Hoy: executive · es», «avisa (warn)» o un campo fijo rotulado «Custom.Categoria». La mitad del detalle de
  // las ejecuciones («DoD PASS») está en dashboard-runs.test.sh con el mismo nombre.
  const vigente = { language: 'en', style: 'detailed', max_chars: 1300 };
  const origen = { language: 'perfil', style: 'perfil', max_chars: 'perfil' };
  for (const [idioma, hoy] of [['es', /Hoy: detallado · inglés · 1300/], ['en', /detailed · English · 1300/]]) {
    const sec = SEC('respuesta', { borrador: { response: vigente }, extras: { vigente, origen } });
    const r = await pantallaConPestanas({ secciones: [...TODAS.filter((id) => id !== 'respuesta').map((id) => SEC(id)), sec], idioma, hash: '#seccion-respuesta' });
    const caja = r.creados.filter((n) => n.attrs.id === 'seccion-respuesta').pop();
    const nodos = []; const walk = (x) => { nodos.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
    const texto = nodos.map((n) => n.textContent || '').join(' | ');
    assert.match(texto, hoy, `${idioma}: lo vigente dicho en llano`);
    if (idioma === 'en') assert.doesNotMatch(texto, /Today: detailed · en\b/, 'el idioma no sale como «en»');
    const pedidos = SEC('pedidos', { borrador: { work_items: WI_RIESGO } });
    const p = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), pedidos], idioma, hash: '#seccion-pedidos' });
    const cajaP = p.creados.filter((n) => n.attrs.id === 'seccion-pedidos').pop();
    const nodosP = []; const walkP = (x) => { nodosP.push(x); (x.hijos || []).forEach(walkP); }; walkP(cajaP);
    const rotulos = nodosP.filter((n) => n.tag === 'label').map((n) => n.textContent || n.attrs.text || '');
    assert.ok(rotulos.includes('Categoria') && rotulos.includes('Probabilidad'), `${idioma}: el campo sin lista se nombra por su última parte: ${rotulos}`);
    assert.ok(!rotulos.some((t) => /^Custom\./.test(t)), `${idioma}: ningún rótulo «Custom.…»: ${rotulos}`);
  }
  // la opción con texto propio se ve sólo con su texto: el valor técnico entre paréntesis («avisa (warn)») no vuelve
  assert.doesNotMatch(ORG.pantalla(), /TX\['repoOpcion_' \+ o\] \+ ' \('/, 'la opción no lleva su valor técnico al lado');
});

// niveles T8 SiteConfig_Niveles_SoloSubeYProponePedido
// 🔴 Falla con: un selector que deja bajar el nivel de la tabla, un nivel en la base escrito igual en el perfil, una
// firma que queda en 2 o más y se sigue ofreciendo para delegar, o un pedido que el lector rechazaría.
test('niveles T8 SiteConfig_Niveles_SoloSubeYProponePedido', async () => {
  const nivel = (p, id) => p.todo(p.sec('aprobaciones')).find((n) => n.tag === 'select' && n.attrs['data-path'] === `approvals.nivel.${id}`);
  const valores = (sel) => sel.hijos.map((o) => o.attrs.value);
  const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['plan-approval', 'compare-waiver'] } })]);
  for (const l of require(path.join(ROOT, 'scripts', 'lib', 'signatures.js')).LEVELS.filter((x) => !esRetirada(x.id))) {
    assert.deepStrictEqual(valores(nivel(p, l.id)), ['1', '2', '3'].slice(l.level - 1), `${l.id}: sólo desde su nivel para arriba`);
  }
  assert.ok(valores(selectorDeFirma(p, 'plan-approval')).includes('delegada'), 'la rutina se ofrece para delegar');
  nivel(p, 'plan-approval').on.change({ target: { value: '2' } });
  let b = await borradorAlRevisar(p);
  assert.deepStrictEqual(b.approvals.levels, { 'plan-approval': 2 });
  assert.deepStrictEqual(b.approvals.delegated_signing, ['compare-waiver'], 'subirla a 2 la saca de la delegación');
  assert.ok(!valores(selectorDeFirma(p, 'plan-approval')).includes('delegada'), 'y ya no se ofrece para delegar');
  const rev = ORG.revisar({ seccion: 'aprobaciones', texto: ORG.formatJson(PERFIL_TYCON), borrador: b, lectores: { 'harness-config': TC } });
  assert.strictEqual(rev.ok, true, JSON.stringify(rev.problems));
  assert.deepStrictEqual(JSON.parse(rev.texto).approvals.levels, { 'plan-approval': 2 });
  // volver al nivel de la tabla saca la clave: el perfil no repite lo que ya dice la tabla
  nivel(p, 'plan-approval').on.change({ target: { value: '1' } });
  b = await borradorAlRevisar(p);
  assert.ok(!('levels' in b.approvals) || b.approvals.levels === '', JSON.stringify(b.approvals));
  // una firma que la tabla pone en 2 no se ofrece para delegar
  assert.ok(!valores(selectorDeFirma(p, 'escape:trust-ran')).includes('delegada'), 'una excepción no se delega');
  // el lector rechaza bajar un nivel aunque llegue escrito a mano
  const bajo = ORG.revisar({ seccion: 'aprobaciones', texto: ORG.formatJson(PERFIL_TYCON), borrador: { approvals: { levels: { 'control-change': 1 } } }, lectores: { 'harness-config': TC } });
  assert.strictEqual(bajo.ok, false);
  // una capa cuyo lector todavía no conoce los niveles no los recibe: los leería como rotos y perdería lo delegado
  const capaCon = (v) => JSON.stringify({ requires: { harness: `>= ${v}` } });
  const gate = (v) => ORG.teamProfileGateProblem({ layerText: capaCon(v), versionImagen: '2026.10.15.48', doc: { ...PERFIL_TYCON, approvals: { levels: { 'plan-approval': 2 } } } });
  assert.match(String(gate(ORG.OWNER_ONLY_SINCE)), /todavía no se puede proponer/);
  assert.ok(String(gate(ORG.OWNER_ONLY_SINCE)).includes(`>= ${ORG.LEVELS_SINCE}`));
  assert.strictEqual(gate(ORG.LEVELS_SINCE), null, 'con la capa al día pasa');
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.match(p.textoDe('aprobaciones'), /Quién firma cada nivel/, 'la sección dice quién firma cada nivel');
  // lo que se lee en cada opción, no sólo que la clave exista: una clave repetida en la tabla de textos se pisa con otra
  const rotulos = (sel) => sel.hijos.map((o) => o.textContent || o.attrs.text || '');
  assert.deepStrictEqual(rotulos(nivel(p, 'compare-waiver')), ['1 · rutina', '2 · excepción', '3 · irreversible']);
  for (const k of ['pantalla.nivelesTitulo', 'pantalla.nivelesAyuda', 'pantalla.nivelesQuienFirma', 'pantalla.nivel1', 'pantalla.nivel2', 'pantalla.nivel3']) {
    const es = textos.t('es', k); const en = textos.t('en', k);
    assert.ok(es && en && es !== k && en !== k && es !== en, `${k} existe y está traducida`);
  }
});

// ── Lo que se lee en gris y en celular ──────────────────────────────────────────────────────────────

/** Las variables de los tres bloques de `site.css`: el claro, el oscuro por preferencia y el oscuro elegido a mano. */
function variablesDelCss() {
  const css = texto('scripts/site/static/site.css');
  const leer = (bloque) => { const v = {}; for (const m of bloque.matchAll(/--([\w-]+):([^;}]+)/g)) v[m[1]] = m[2].trim(); return v; };
  const claro = leer((/^:root\{color-scheme:light;([^}]*)\}/m.exec(css) || [])[1] || '');
  const oscuroMedia = leer((/@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="light"\]\)\{([^}]*)\}/.exec(css) || [])[1] || '');
  const oscuroMano = leer((/^:root\[data-theme="dark"\]\{([^}]*)\}/m.exec(css) || [])[1] || '');
  return { css, temas: { claro, oscuroMedia: { ...claro, ...oscuroMedia }, oscuroMano: { ...claro, ...oscuroMano } } };
}
/** Un color de CSS (#rgb, #rrggbb, rgba(…)) como [r, g, b, alfa]. */
function rgba(c) {
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) return [...m[1]].map((x) => parseInt(x + x, 16)).concat(1);
  m = /^rgba?\(([^)]+)\)$/.exec(c);
  if (m) { const p = m[1].split(',').map((x) => Number(x.trim())); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
  throw new Error(`color que la prueba no sabe leer: ${c}`);
}
/** `arriba` (con su alfa) puesto sobre `abajo` (opaco). */
const componer = (arriba, abajo) => [0, 1, 2].map((i) => arriba[i] * arriba[3] + abajo[i] * (1 - arriba[3])).concat(1);
/** El contraste de WCAG 2 entre dos colores opacos. */
function contraste(a, b) {
  const lum = (c) => { const [r, g, bb] = c.slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bb; };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

// T53 2.79-Css_Contraste @story-2.79 @ac-43
// 🔴 Falla con: `--muted` del claro en #7d7b75 (3,75 sobre `--page`), o el motivo de la ficha gris en `--muted` sobre la
//    trama (2,94).
test('T53 2.79-Css_Contraste @story-2.79 @ac-43 — el gris de los textos y el del motivo de NO MEDIDO se leen en los dos temas', () => {
  const { css, temas } = variablesDelCss();
  const col = (v, nombre) => { assert.ok(v[nombre], `--${nombre} está definida`); return rgba(v[nombre]); };
  for (const [tema, v] of Object.entries(temas)) {
    const muted = col(v, 'muted');
    for (const fondo of ['page', 'surface']) {
      const c = contraste(muted, col(v, fondo));
      assert.ok(c >= 4.5, `${tema}: --muted sobre --${fondo} da ${c.toFixed(2)}`);
    }
    // la trama es un color con alfa: se mide compuesta sobre cada fondo donde va
    for (const fondo of ['page', 'surface', 'surface-2']) {
      const c = contraste(col(v, 'nm-ink'), componer(col(v, 'hatch'), col(v, fondo)));
      assert.ok(c >= 4.5, `${tema}: --nm-ink sobre la trama encima de --${fondo} da ${c.toFixed(2)}`);
    }
  }
  assert.match(css, /\.tile\.blind \.t-den\{[^}]*color:var\(--nm-ink\)/, 'el motivo de la ficha gris va en --nm-ink, no en --muted');
});

// T54 2.79-Grises_LasCincoUbicaciones @story-2.79 @ac-43
// 🔴 Falla con: el repo sin política como frase gris al lado del botón, el nombre del proyecto como campo apagado, o la
//    nota de la integración tachada en letra de 12 px y --muted.
test('T54 2.79-Grises_LasCincoUbicaciones @story-2.79 @ac-43 — el aviso de seguridad, los proyectos, el examen y la nota tachada', async () => {
  const dentro = (n) => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(n); return out; };
  const dice = (n) => n.textContent || n.attrs.text || '';
  // (4) el repo sin política: un aviso con la clase de advertencia, no una frase gris al lado del botón
  const motivo = 'el repo no tiene una política que pida revisión en main: sin ella, la identidad del sitio podría escribir main';
  const r = await pantallaConPestanas({ secciones: TODAS.map((id) => SEC(id)), extras: { proponer: { operaciones: { habilitado: false, codigo: 'sin_politica', motivo } } } });
  const caja = r.creados.filter((n) => n.attrs.id === 'seccion-canal').pop();
  const avisos = dentro(caja).filter((n) => /\bmsg warn\b/.test(n.attrs.class || ''));
  assert.ok(avisos.some((a) => dentro(a).some((x) => dice(x).includes(motivo))), 'el repo sin política sale como advertencia, con su motivo');
  assert.ok(!dentro(caja).some((n) => /por-que/.test(n.attrs.class || '') && dice(n).includes(motivo)), 'no como frase gris al lado del botón');
  // (5) Responsable por proyecto: el nombre del proyecto es texto
  const resp = SEC('responsables', { borrador: { owners: { default: LEAD, by_project: { 'Proyecto Uno': 'u@acme.example' } } } });
  const p = await pantallaConPestanas({ secciones: [resp, ...TODAS.filter((id) => id !== 'responsables').map((id) => SEC(id))] });
  const cajaR = p.creados.filter((n) => n.attrs.id === 'seccion-responsables').pop();
  const apagados = dentro(cajaR).filter((n) => ['input', 'select'].includes(n.tag) && n.attrs.disabled);
  assert.deepStrictEqual(apagados.map((n) => n.attrs.value || n.attrs['data-path']), [], 'ningún campo apagado para el nombre');
  assert.ok(dentro(cajaR).some((n) => !['input', 'select', 'textarea'].includes(n.tag) && dice(n) === 'Proyecto Uno'), 'el nombre se ve como texto');
  // (2) y (3): el examen de revisores y la nota de la integración tachada no van en letra chica gris
  const { css } = variablesDelCss();
  const regla = (sel) => { const m = new RegExp(`(?:^|\\})${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`, 'm').exec(css); assert.ok(m, `${sel} está en site.css`); return m[1]; };
  for (const sel of ['.ct-nota', '.lista .estado']) {
    const r1 = regla(sel);
    const px = Number((/font-size:([\d.]+)px/.exec(r1) || [])[1]);
    assert.ok(px >= 13, `${sel}: letra de ${px} px`);
    assert.doesNotMatch(r1, /color:var\(--(muted|ink-3)\)/, `${sel}: no en el gris claro`);
  }
  assert.match(texto('scripts/site/tabs/how-it-works.js'), /class="ct-nota">\$\{esc\(T\('comoTrabaja\.orgIntegracionesAyuda'\)\)/, 'la nota tachada usa esa clase');
  assert.match(regla('.pill.nm'), /color:var\(--nm-ink\)/, 'la marca de NO MEDIDO del examen va en --nm-ink, sobre la trama');
});

/** Un navegador del arnés contra el sitio, al ancho dado; `fn(page)` mide. */
async function enNavegador({ ancho, ruta, alto = 800 }, fn) {
  await conPestana({ fuentes: fuentesCon({ ops: null, config: opsBase() }) }, async ({ h, entrar }) => {
    const lead = await entrar(LEAD);
    const navegador = await PLAYWRIGHT.chromium.launch();
    try {
      const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto } });
      await ctx.setExtraHTTPHeaders({ cookie: lead });
      const page = await ctx.newPage();
      await page.goto(`${h.base}${ruta}`);
      await page.waitForLoadState('networkidle');
      await fn(page, { alto });
    } finally { await navegador.close(); }
  });
}
const SIN_PLAYWRIGHT = process.env.E2E_REQUIRED === '1' ? false : (!PLAYWRIGHT && PINNED_PW.locate().why);

// T60 2.79-Configuracion_PestanasSinBarraSuelta @story-2.79 @ac-49
// 🔴 Falla con: `.pestanas` con desplazamiento vertical (la barra suelta) o el menú que corta «Configuración» a «Con…».
test('T60 2.79-Configuracion_PestanasSinBarraSuelta @story-2.79 @ac-49 — a 600 px, sin barra suelta y el menú entero', { skip: SIN_PLAYWRIGHT, timeout: 120000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  await enNavegador({ ancho: 600, ruta: '/configuracion' }, async (page) => {
    await page.locator('.pestanas').first().waitFor({ timeout: 20000 });
    const m = await page.evaluate(() => {
      const p = document.querySelector('.pestanas');
      const vista = document.documentElement.clientWidth;
      const enlaces = [...document.querySelectorAll('.tabs a')].map((a) => { const r = a.getBoundingClientRect(); return { t: a.textContent.trim(), izq: r.left, der: r.right, corta: a.scrollWidth > a.clientWidth + 1 }; });
      return { scrollH: p.scrollHeight, clientH: p.clientHeight, overflowY: getComputedStyle(p).overflowY, vista, enlaces };
    });
    assert.ok(m.scrollH <= m.clientH || m.overflowY === 'hidden', `.pestanas: alto ${m.scrollH} contra ${m.clientH} visible, overflow-y ${m.overflowY}`);
    for (const e of m.enlaces) assert.ok(!e.corta && e.izq >= 0 && e.der <= m.vista + 0.5, `el menú corta «${e.t}» (${e.izq}–${e.der} de ${m.vista})`);
    assert.ok(m.enlaces.some((e) => /Configuración/.test(e.t)), `«Configuración» está en el menú: ${m.enlaces.map((e) => e.t)}`);
  });
});

// T61 2.79-Celular_SoloLaBarraFija @story-2.79 @ac-50
// 🔴 Falla con: el menú con el tema y el idioma pegados arriba, debajo de la barra, a 390 px.
test('T61 2.79-Celular_SoloLaBarraFija @story-2.79 @ac-50 — a 390 px sólo queda fija la barra de arriba', { skip: SIN_PLAYWRIGHT, timeout: 120000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  await enNavegador({ ancho: 390, alto: 844, ruta: '/' }, async (page, { alto }) => {
    await page.locator('header.barra').waitFor({ timeout: 20000 });
    const fijos = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((n) => ['fixed', 'sticky'].includes(getComputedStyle(n).position) && n.getBoundingClientRect().height > 0)
      .map((n) => ({ que: n.tagName.toLowerCase() + (n.className ? '.' + String(n.className).split(' ')[0] : ''), alto: n.getBoundingClientRect().height })));
    assert.deepStrictEqual(fijos.map((f) => f.que), ['header.barra'], `lo fijo arriba: ${JSON.stringify(fijos)}`);
    assert.ok(fijos[0].alto < alto / 4, `la barra mide ${fijos[0].alto} de ${alto}`);
  });
});

// 2.79-Gravedades_ValorCruzado_Avisa
// 🔴 Falla con: una gravedad guardada con el valor de otra («Crítica» como «Alto (15-20)») que la tabla muestra sin
//    decir nada, el sitio que lo corrige solo (decisión 11), o un aviso sobre un valor del mismo nombre en otro género
//    («Alta» como «Alto») o sobre un valor que no nombra ninguna gravedad (un número, un texto libre).
test('T73 2.79-Gravedades_ValorCruzado_Avisa @story-2.79 @ac-66 — la fila avisa el valor que nombra otra gravedad, y sólo ése', async () => {
  const cruzado = JSON.parse(JSON.stringify(WI_TABLA));
  cruzado.by_severity.high['Custom.PrioridadDelRiesgo'] = '🟠 Alto (15-20)';
  const t = await tablaDePedidos(cruzado);
  const aviso = (g, campo) => t.en(`work_items.by_severity.${g}.${campo}.gravedad`);
  assert.ok(aviso('critical', 'Custom.PrioridadDelRiesgo'), '«Crítica» guardada como «Alto (15-20)»: avisa');
  assert.match(aviso('critical', 'Custom.PrioridadDelRiesgo').textContent, /Alto \(15-20\)/, 'el aviso nombra el valor guardado');
  assert.strictEqual(aviso('high', 'Custom.PrioridadDelRiesgo'), undefined, '«Alta» como «Alto»: es la misma gravedad');
  for (const [g, campo] of [['critical', 'Custom.Impacto'], ['moderate', 'Custom.Impacto'], ['low', 'Custom.Disparador']]) assert.strictEqual(aviso(g, campo), undefined, `${g} ${campo}: sin nombre de gravedad, sin aviso`);
  assert.deepStrictEqual(await t.revisado(), cruzado, 'avisa sin corregir nada');
  // pase adversarial: el valor en minúscula, en mayúsculas o con otra tilde avisa igual, y con la página en inglés
  // también (los valores se guardan en el idioma del proceso, no en el de quien mira); un texto que sólo se parece, no
  for (const [g, valor, avisa] of [['critical', 'alto', true], ['critical', 'ALTO', true], ['low', 'crítico', true], ['high', 'Critica', true], ['critical', 'medio', true], ['moderate', 'Raja', false], ['high', 'alta', false]]) {
    for (const idioma of ['es', 'en']) {
      const w = JSON.parse(JSON.stringify(WI_TABLA));
      w.by_severity[g]['Custom.PrioridadDelRiesgo'] = valor;
      const u = await tablaDePedidos(w, LISTAS_RIESGO, idioma);
      const a = u.en(`work_items.by_severity.${g}.Custom.PrioridadDelRiesgo.gravedad`);
      assert.strictEqual(Boolean(a), avisa, `${idioma}: «${valor}» guardado en ${g} ${avisa ? 'avisa' : 'no avisa'}`);
    }
  }
});

// 2.79-Firmas_UnaFilaPorFirmaYValorDesconocido
// 🔴 Falla con: las formas de pedir una misma firma (el guion y su frase de escape) en filas sueltas que parecen firmas
//    distintas, una fila que mezcla sus estados en uno, una forma que no dice cómo se pide, o un valor guardado fuera del
//    catálogo —en la delegación o en sólo del dueño— que la tabla no muestra y por eso no se puede quitar.
test('T64 2.79-Firmas_UnaFilaPorFirmaYValorDesconocido @story-2.79 @ac-53 — una fila por firma, cada forma con su estado; el desconocido, con su error y Quitar', async () => {
  const SIGS = require(path.join(ROOT, 'scripts', 'lib', 'signatures.js'));
  const grupos = new Map();
  for (const f of SIGS.SIGNATURES) { const k = f.covers.join(','); grupos.set(k, [...(grupos.get(k) || []), f.id]); }
  const nodos = (p) => p.todo(p.sec('aprobaciones'));
  let p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', owner_only: ['escape:no-deep-review'] } })]);
  assert.strictEqual(p.error, null);
  const filas = nodos(p).filter((n) => n.attrs['data-firma-grupo']);
  // las retiradas van juntas en un renglón (A184): cuentan por cuántas firmas junta
  const enRetiradas = Number((nodos(p).find((n) => n.attrs['data-firma-retiradas']) || { attrs: {} }).attrs['data-firma-retiradas'] || 0);
  assert.strictEqual(filas.length + enRetiradas, grupos.size, 'una fila por firma, no por forma');
  const fila = filas.find((n) => n.attrs['data-firma-grupo'] === 'adversarial-skip');
  assert.ok(fila, 'la fila del pase adversarial');
  const dentro = p.todo(fila);
  const estado = (id) => (dentro.find((n) => n.tag === 'select' && n.attrs['data-path'] === `approvals.firma.${id}`) || {}).value;
  assert.deepStrictEqual(grupos.get('adversarial-skip').map((id) => estado(id) || ''), ['', 'dueno'], 'cada forma con su propio estado, sin mezclarlos');
  const texto = dentro.map((n) => n.textContent || '').join(' ');
  assert.match(texto, /con su comando/, 'dice cómo se pide el guion');
  assert.match(texto, /con la frase/, 'y cómo se pide la frase del freno');
  // prender y apagar una forma de la fila deja el archivo igual
  const sel = () => nodos(p).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'approvals.firma.escape:no-deep-review');
  sel().on.change({ target: { value: '' } });
  sel().on.change({ target: { value: 'dueno' } });
  assert.deepStrictEqual((await borradorAlRevisar(p)).approvals.owner_only, ['escape:no-deep-review']);
  // lo guardado que no está en el catálogo: su fila, con el error y el botón para quitarlo, en las dos listas
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['refresh-after-main', 'firma-que-no-existe'], owner_only: ['otra-que-no-existe'] } })]);
  for (const v of ['firma-que-no-existe', 'otra-que-no-existe']) {
    const f = nodos(p).find((n) => n.attrs['data-firma-desconocida'] === v);
    assert.ok(f, `la fila de ${v}`);
    assert.ok(p.todo(f).some((n) => n.attrs.class === 'err' && n.textContent.includes(v)), `${v}: el error`);
    assert.ok(p.todo(f).some((n) => n.tag === 'button' && n.textContent === 'Quitar'), `${v}: el botón para quitarlo`);
  }
  p.todo(nodos(p).find((n) => n.attrs['data-firma-desconocida'] === 'firma-que-no-existe')).find((n) => n.tag === 'button' && n.textContent === 'Quitar').on.click();
  p.todo(nodos(p).find((n) => n.attrs['data-firma-desconocida'] === 'otra-que-no-existe')).find((n) => n.tag === 'button' && n.textContent === 'Quitar').on.click();
  const ap = (await borradorAlRevisar(p)).approvals;
  assert.deepStrictEqual(ap.delegated_signing, ['refresh-after-main'], 'quitar saca sólo el desconocido');
  assert.strictEqual(ap.owner_only, undefined, 'la lista que queda vacía se saca');
});

// 2.79-Firmas_LoQueElLectorRechaza: la pantalla no deja guardar en las listas de firmas lo que el lector rechazaría
// 🔴 Falla con: un «off» o un nombre de grupo en «sólo del dueño» que la pantalla da por bueno (el lector descarta la
//    lista entera y se cae la delegación en todas las máquinas), o un id con espacios que la pantalla marca como
//    desconocido aunque el lector lo acepta. El veredicto es el del lector (validarTipo), no una copia de su regla.
test('T64 2.79-Firmas_LoQueElLectorRechaza @story-2.79 @ac-53 — la fila de error sale por cada valor que el lector rechaza en su lista, y sólo por ésos', async () => {
  const nodos = (p) => p.todo(p.sec('aprobaciones'));
  const SIGS = require(path.join(ROOT, 'scripts', 'lib', 'signatures.js'));
  // un grupo que no es también el id de una firma (la mayoría se llaman como su única firma)
  const grupo = Object.keys(SIGS.GROUPS).find((g) => !SIGS.SIGNATURES.some((s) => s.id === g));
  const id = SIGS.SIGNATURES[0].id;
  const approvals = { relay_session: 'coordinadora', delegated_signing: [grupo], owner_only: ['off', grupo, ` ${id} `] };
  // el lector, con la lista entera: rechaza «sólo del dueño» y acepta las delegadas
  const tipo = (k) => TC.VOCABULARIO.approvals[k];
  assert.ok(TC.validarTipo(tipo('owner_only'), approvals.owner_only), 'el lector rechaza la lista de sólo del dueño');
  assert.strictEqual(TC.validarTipo(tipo('delegated_signing'), approvals.delegated_signing), null, 'y acepta las delegadas');
  let p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals })]);
  assert.strictEqual(p.error, null);
  const filas = () => nodos(p).filter((n) => n.attrs['data-firma-desconocida']).map((n) => n.attrs['data-firma-desconocida']);
  assert.deepStrictEqual(filas().sort(), ['off', grupo].sort(), 'avisa «off» y el grupo (en sólo del dueño), no el id con espacios');
  for (const v of ['off', grupo]) p.todo(nodos(p).find((n) => n.attrs['data-firma-desconocida'] === v)).find((n) => n.tag === 'button' && n.textContent === 'Quitar').on.click();
  const ap = (await borradorAlRevisar(p)).approvals;
  // lo que se guarda pasa por el mismo lector
  assert.strictEqual(TC.validarTipo(tipo('owner_only'), ap.owner_only), null, `lo que queda en sólo del dueño lo acepta el lector: ${JSON.stringify(ap.owner_only)}`);
  assert.deepStrictEqual(ap.owner_only, [` ${id} `], 'el id con espacios se queda');
  // «Quitar» el grupo de sólo del dueño no lo saca de las delegadas, donde vale
  assert.deepStrictEqual(ap.delegated_signing, [grupo], 'el grupo sigue en las delegadas, donde vale');
  // sin el lector, la pantalla no inventa el veredicto: no marca nada y el lector lo juzga al revisar
  p = await pantallaFalsa([{ ...seccionPerfil('aprobaciones', { approvals }), extras: ORG.extrasDeAprobaciones(null) }]);
  assert.deepStrictEqual(filas(), [], 'sin el lector, ninguna fila de error inventada');
  // cada valor vale solo, pero la lista entera no: «off» junto a un grupo en las delegadas. La fila sale por la lista y
  // ofrece quitar uno; lo que queda lo acepta el lector
  const juntos = { relay_session: 'coordinadora', delegated_signing: ['off', grupo] };
  assert.ok(TC.validarTipo(tipo('delegated_signing'), juntos.delegated_signing), 'el lector rechaza la combinación');
  p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: juntos })]);
  const lista = nodos(p).find((n) => n.attrs['data-firma-lista'] === 'delegated_signing');
  assert.ok(lista, 'la fila de la lista que el lector rechaza');
  const quitarOff = p.todo(lista).find((n) => n.tag === 'button' && n.attrs['data-quitar'] === 'off');
  assert.ok(quitarOff, 'ofrece quitar «off»');
  quitarOff.on.click();
  const queda = (await borradorAlRevisar(p)).approvals.delegated_signing;
  assert.strictEqual(TC.validarTipo(tipo('delegated_signing'), Array.isArray(queda) ? queda : [queda]), null, `lo que queda lo acepta el lector: ${JSON.stringify(queda)}`);
  assert.ok(!nodos(p).some((n) => n.attrs['data-firma-lista']), 'con la lista cambiada, la fila ya no sale');
});

// 2.79-AgregarProducto_PipelinesDelProyecto
// 🔴 Falla con: «Agregar un producto» que ofrece siempre los pipelines del proyecto de operaciones, aunque el producto
//    viva en otro, o un campo de proyecto que no arranca en el de operaciones o que al cambiarlo no recarga la lista.
test('T65 2.79-AgregarProducto_PipelinesDelProyecto @story-2.79 @ac-54 — el proyecto del producto arranca en operaciones y elige de qué proyecto son los pipelines', async () => {
  const sec = { id: 'despliegues', titulo: 'despliegues', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], extras: { plataforma: 'azure', org: 'acme', proyecto: 'Ops' }, borrador: { deployments: { provider: 'azure', products: {} } } };
  const POR_PROYECTO = { Ops: [{ id: 7, nombre: 'Ops-Noche', carpeta: null }], Ventas: [{ id: 41, nombre: 'Ventas-CD', carpeta: null }] };
  const p = await pantallaFalsa([sec], { '/api/config/pipelines': (c) => ({ ok: true, pipelines: POR_PROYECTO[c.project] || [] }) });
  assert.strictEqual(p.error, null);
  const esperar = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  await esperar();
  const nodos = () => p.todo(p.sec('despliegues'));
  const proyecto = () => nodos().find((n) => n.tag === 'input' && n.attrs['data-path'] === 'deployments.proyectoDelProducto');
  const opciones = () => (nodos().find((n) => n.tag === 'select' && n.attrs['data-path'] === 'deployments.pipeline') || { hijos: [] }).hijos.map((o) => o.textContent);
  assert.ok(proyecto(), 'el campo «Proyecto del producto»');
  assert.strictEqual(proyecto().value || proyecto().attrs.value, 'Ops', 'arranca en el proyecto de operaciones');
  assert.ok(opciones().includes('Ops-Noche'), 'con los pipelines de operaciones');
  proyecto().on.change({ target: { value: 'Ventas' } });
  await esperar();
  assert.deepStrictEqual(p.pedidos.filter((x) => x.ruta === '/api/config/pipelines').map((x) => x.cuerpo.project), ['Ops', 'Ventas'], 'al cambiarlo, pide la lista de ese proyecto');
  assert.ok(opciones().includes('Ventas-CD') && !opciones().includes('Ops-Noche'), `el desplegable trae los del producto: ${opciones()}`);
  assert.strictEqual(proyecto().value || proyecto().attrs.value, 'Ventas', 'el campo queda en el proyecto elegido');
});

// 2.79-Personas_Prolijas
// 🔴 Falla con: el estado de una invitación pegado a su «Revocar» («todavía no entróRevocar»), el ejemplo del campo de
//    productos cortado, o el rol que se llama «dev» en un lado y «Programador» en la lista.
test('T70 2.79-Personas_Prolijas @story-2.79 @ac-63 — el estado separado del botón, el ejemplo entero y «programador» en todos lados', async () => {
  const sec = { id: 'sitio', titulo: 'sitio', repo: 'operaciones', estado: 'cargado', soloLectura: false, problems: [], avisos: [], borrador: { site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV] }] } },
    extras: { conAcceso: true, invitaciones: { boton: true, permiso: { ok: true }, estados: { [DEV]: { estado: 'enviada', texto: 'invitación enviada, todavía no entró' } } } } };
  const p = await pantallaFalsa([sec]);
  assert.strictEqual(p.error, null);
  const nodos = p.todo(p.sec('sitio'));
  const invitado = nodos.find((n) => n.attrs.class === 'invitado');
  assert.ok(invitado, 'el estado de la invitación');
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  assert.match(css, /\.invitado\{[^}]*gap:/, 'el estado y «Revocar» con espacio entre los dos');
  const productos = nodos.find((n) => n.tag === 'input' && n.attrs.class === 'productos');
  assert.ok(productos, 'el campo de productos con su clase');
  const ancho = Number((/\.invitar input\.productos\{[^}]*min-width:(\d+)ch/.exec(css) || [])[1]);
  assert.ok(ancho >= productos.attrs.placeholder.length, `el ejemplo («${productos.attrs.placeholder}») entra en el campo (${ancho}ch)`);
  const texto = p.textoDe('sitio');
  assert.doesNotMatch(texto, /como dev\b/, 'el rol no se llama «dev» en la ayuda');
  assert.match(texto, /como programador/, 'se llama como en la lista');
  assert.match(texto, /Programador/, 'la lista dice Programador');
});

// 2.79-Cerrar_DosNombres
// 🔴 Falla con: «Cerrar» que pliega el panel de un repo con el mismo nombre que «Cerrar» la diferencia aceptada, que
//    sí cambia algo: es fácil confundirlos.
test('T71 2.79-Cerrar_DosNombres @story-2.79 @ac-64 — «Dar por cerrada» para la diferencia aceptada, «Plegar» para el panel del repo', () => {
  const TX = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.strictEqual(TX.t('es', 'pantalla.cerrar'), 'Dar por cerrada');
  assert.strictEqual(TX.t('es', 'pantalla.repoCerrar'), 'Plegar');
  assert.notStrictEqual(TX.t('en', 'pantalla.cerrar'), TX.t('en', 'pantalla.repoCerrar'), 'distintos también en inglés');
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'org-config.js'), 'utf8');
  // el botón dice que trabaja mientras revisa (botonQueTrabaja)
  assert.match(src, /text: T\('pantalla\.cerrar'\) \}, function \(\) \{ return revisarSeccion\(s, \{ accion: 'close'/, 'la diferencia aceptada usa «Dar por cerrada»');
  assert.match(src, /r\.abierto \? T\('pantalla\.repoCerrar'\)/, 'el panel del repo, «Plegar»');
});

// 2.79-AyudaAprobaciones_OpcionExiste
// 🔴 Falla con: la ayuda de «Quién autoriza saltarse un control» que dice «si no, dejá «No»» cuando las opciones son
//    otras: la persona busca una opción que no está.
test('T72 2.79-AyudaAprobaciones_OpcionExiste @story-2.79 @ac-65 — la opción que cita la ayuda está en la lista', async () => {
  const TX = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  for (const idioma of ['es', 'en']) {
    const ayuda = TX.t(idioma, 'pantalla.para.aprobaciones');
    const citadas = [...ayuda.matchAll(/(?:dejá|leave) «([^»]+)»/g)].map((m) => m[1]);
    assert.ok(citadas.length, `${idioma}: la ayuda cita la opción por defecto`);
    const opciones = [TX.t(idioma, 'pantalla.quienReenviaElOkNo'), TX.t(idioma, 'pantalla.quienReenviaElOkSi')];
    for (const c of citadas) assert.ok(opciones.some((o) => o.startsWith(c)), `${idioma}: «${c}» es una de ${JSON.stringify(opciones)}`);
  }
});

// 2.79-Firmas_PorNivelConMatrizYSinIds
// 🔴 Falla con: las firmas en una sola lista sin su nivel, un bloque sin la frase de quién lo firma, una fila en el bloque
//    de un nivel que no es el mayor de sus formas, la matriz corta ausente o distinta de la de la guía, un nombre interno
//    del catálogo («plan-approval», «extra-round») a la vista, «pasala a la ventana» en una firma de nivel 2 que no se
//    delega, los encabezados apilados en vez de en columnas, o la página que se corre de costado a 390 px.
const SIGS_79 = () => require(path.join(ROOT, 'scripts', 'lib', 'signatures.js'));
/** La matriz «¿Quién firma? En corto» de la guía del sitio en ese idioma: sus renglones, celda por celda. */
function matrizDeLaGuia(idioma) {
  const texto = fs.readFileSync(path.join(ROOT, 'guides', idioma === 'en' ? 'organization-site.en.md' : 'organization-site.md'), 'utf8').split('\n');
  const desde = texto.findIndex((l) => l.includes(idioma === 'en' ? '**Who signs? In short.**' : '**¿Quién firma? En corto.**'));
  assert.ok(desde >= 0, `${idioma}: la guía tiene la matriz corta`);
  const filas = [];
  for (let i = desde + 1; i < texto.length; i++) {
    const l = texto[i].trim();
    if (!l) { if (filas.length) break; continue; }
    if (!l.startsWith('|')) break;
    if (/^\|[-|\s]+\|$/.test(l)) continue;
    filas.push(l.split('|').slice(1, -1).map((c) => c.trim().replace(/\\\*/g, '*')));
  }
  return filas;
}
test('T76 2.79-Firmas_PorNivelConMatrizYSinIds @story-2.79 @ac-69 — por nivel, con la matriz de la guía arriba, sin ids y sin ofrecer delegar lo que no se delega', async () => {
  const SIG = SIGS_79();
  const nivelDe = new Map(SIG.LEVELS.map((l) => [l.id, l.level]));
  // como el sitio: lo que nunca se delega no sube el nivel de su firma
  const nivelDeForma = (f) => Math.max(...f.covers.filter((c) => !SIG.NOT_DELEGATED.includes(c)).map((c) => nivelDe.get(c) || 3));
  const grupos = new Map();
  for (const f of SIG.SIGNATURES) { const k = f.covers.join(','); grupos.set(k, Math.max(grupos.get(k) || 0, nivelDeForma(f))); }
  for (const idioma of ['es', 'en']) {
    const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', owner_only: ['critical-waiver'] } })], {}, idioma);
    assert.strictEqual(p.error, null);
    const nodos = p.todo(p.sec('aprobaciones'));
    // los tres bloques, en orden, cada uno con su frase
    const bloques = nodos.filter((n) => n.attrs['data-nivel-bloque']);
    assert.deepStrictEqual(bloques.map((b) => b.attrs['data-nivel-bloque']), ['1', '2', '3'], `${idioma}: los tres bloques en orden`);
    for (const b of bloques) assert.ok(p.todo(b).some((n) => (n.textContent || '').length > 20), `${idioma}: el bloque ${b.attrs['data-nivel-bloque']} dice qué es y quién lo firma`);
    // cada fila en el bloque del mayor nivel de sus formas, y los bloques en el orden de la tabla
    const enOrden = nodos.filter((n) => n.attrs['data-nivel-bloque'] || n.attrs['data-firma-grupo']);
    let actual = 0;
    for (const n of enOrden) {
      if (n.attrs['data-nivel-bloque']) { actual = Number(n.attrs['data-nivel-bloque']); continue; }
      assert.strictEqual(actual, grupos.get(n.attrs['data-firma-grupo']), `${idioma}: ${n.attrs['data-firma-grupo']} va en el bloque de su nivel`);
    }
    const enRetiradas = Number((nodos.find((n) => n.attrs['data-firma-retiradas']) || { attrs: {} }).attrs['data-firma-retiradas'] || 0);
    assert.strictEqual(enOrden.filter((n) => n.attrs['data-firma-grupo']).length + enRetiradas, grupos.size, `${idioma}: todas las firmas (las retiradas, juntas)`);
    // la matriz corta, igual a la de la guía
    const matriz = nodos.find((n) => n.attrs['data-matriz'] === 'corta');
    assert.ok(matriz, `${idioma}: la matriz corta está arriba de los bloques`);
    assert.ok(nodos.indexOf(matriz) < nodos.indexOf(bloques[0]), `${idioma}: la matriz va antes que los bloques`);
    const filas = p.todo(matriz).filter((n) => n.attrs.role === 'row').map((r) => p.todo(r).filter((c) => ['cell', 'columnheader', 'rowheader'].includes(c.attrs.role)).map((c) => c.textContent));
    assert.deepStrictEqual(filas, matrizDeLaGuia(idioma), `${idioma}: la matriz del sitio es la de la guía`);
    // ningún nombre interno del catálogo a la vista
    const visible = nodos.map((n) => n.textContent || '').join(' \n ');
    // los que tienen guion o dos puntos: «emergency» es también una palabra del texto en inglés
    const ids = new Set([...SIG.SIGNATURES.map((f) => f.id), ...SIG.LEVELS.map((l) => l.id)].filter((id) => /[-:]/.test(id)));
    for (const id of ids) assert.ok(!visible.includes(id), `${idioma}: «${id}» no se ve`);
    // una firma de nivel 2 en «Sólo el dueño» no invita a delegarla
    const exime = nodos.find((n) => n.attrs['data-firma-grupo'] === 'critical-waiver');
    assert.ok(exime, `${idioma}: la fila de eximir un crítico`);
    const suTexto = p.todo(exime).map((n) => n.textContent || '').join(' ');
    assert.doesNotMatch(suTexto, /pasala a la ventana|move it to the window/, `${idioma}: no ofrece delegar una firma de nivel 2`);
  }
});

// la parte con navegador: a 1280 los encabezados en columnas; a 390, en los dos temas, sin desplazarse de costado. Desde el
// AC 71 la tabla de firmas lleva también el nivel (tres columnas) y la de niveles aparte ya no está: eso lo mide la T78
test('T76 2.79-Firmas_PorNivelConMatrizYSinIds @story-2.79 @ac-69 — en el navegador: encabezados en columnas y sin desplazamiento a 390 px', { skip: SIN_PLAYWRIGHT, timeout: 180000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  const SERVER = require(path.join(ROOT, 'scripts', 'site', 'server.js'));
  const sitio = SERVER.crearSitioDemo({ env: { SITE_DEMO: '1' }, dir: tmp('demo-firmas-'), log: () => {} });
  await sitio.iniciar();
  await new Promise((r) => sitio.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${sitio.server.address().port}`;
  const navegador = await PLAYWRIGHT.chromium.launch();
  try {
    for (const [ancho, tema] of [[1280, 'light'], [390, 'light'], [390, 'dark']]) {
      const ctx = await navegador.newContext({ viewport: { width: ancho, height: 900 }, colorScheme: tema });
      const page = await ctx.newPage();
      await page.goto(`${base}/configuracion#seccion-aprobaciones`);
      await page.locator('.tabla2.firmas').first().waitFor({ state: 'attached', timeout: 60000 });
      await page.locator('#seccion-aprobaciones').scrollIntoViewIfNeeded();
      const m = await page.evaluate(() => {
        const cab = (sel) => [...document.querySelectorAll(`${sel} [role=columnheader]`)].filter((x) => x.getBoundingClientRect().height > 0).map((x) => Math.round(x.getBoundingClientRect().top));
        return { firmas: cab('.tabla2.firmas'), ancho: document.documentElement.scrollWidth, vista: document.documentElement.clientWidth };
      });
      assert.ok(m.ancho <= m.vista, `${ancho} ${tema}: la página mide ${m.ancho} de ancho contra ${m.vista} visibles`);
      if (ancho === 1280) {
        assert.strictEqual(m.firmas.length, 3, 'firmas: tres encabezados a la vista (firma, nivel y quién la firma)');
        assert.strictEqual(new Set(m.firmas).size, 1, `firmas: los encabezados en columnas, a la misma altura (${m.firmas})`);
      }
      await ctx.close();
    }
  } finally {
    await navegador.close();
    await sitio.cerrar();
  }
});

// 2.79-Firmas_UnaSolaTablaConNivel
// 🔴 Falla con: la tabla «El nivel de cada firma» todavía aparte, una cosa cubierta sin su selector de nivel o con dos
//    (`save:sensible`, que comparte la fila de su firma, o `emergency`, que no tiene firma del catálogo), la misma firma con un nombre en
//    la fila y otro en su selector de nivel, o subir el nivel que deja «Delegada» en el selector de quién firma de la fila.
test('T78 2.79-Firmas_UnaSolaTablaConNivel @story-2.79 @ac-71 — una tabla con firma, nivel y quién; un selector por cada nivel; subir a 2 saca «Delegada» en la fila', async () => {
  const SIG = SIGS_79();
  const TX = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const clase = (n, c) => new RegExp(`(^| )${c}( |$)`).test(n.attrs.class || '');
  const nombre = (idioma, pref, id, porDefecto) => { const v = TX.t(idioma, `${pref}${id}`); return v === `${pref}${id}` ? porDefecto : v; };
  const valores = (sel) => sel.hijos.map((o) => o.attrs.value);
  for (const idioma of ['es', 'en']) {
    const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', delegated_signing: ['plan-approval', 'compare-waiver'] } })], {}, idioma);
    assert.strictEqual(p.error, null);
    const nodos = () => p.todo(p.sec('aprobaciones'));
    assert.ok(!nodos().some((n) => clase(n, 'tabla2') && clase(n, 'niveles')), `${idioma}: ya no está la tabla de niveles aparte`);
    const tablas = nodos().filter((n) => clase(n, 'tabla2') && clase(n, 'firmas'));
    assert.strictEqual(tablas.length, 1, `${idioma}: una sola tabla de firmas`);
    const cab = p.todo(tablas[0]).filter((n) => n.attrs.role === 'columnheader').map((n) => n.textContent);
    assert.deepStrictEqual(cab, ['pantalla.firmasColFirma', 'pantalla.nivelesColNivel', 'pantalla.firmasColQuien'].map((k) => TX.t(idioma, k)), `${idioma}: tres columnas, la firma, su nivel y quién la firma`);
    const dentro = p.todo(tablas[0]);
    const filas = dentro.filter((n) => n.attrs.role === 'row');
    const filaDe = (sel) => filas.find((r) => r !== filas[0] && p.todo(r).includes(sel));
    for (const l of SIG.LEVELS.filter((x) => !esRetirada(x.id))) {
      const sels = nodos().filter((n) => n.tag === 'select' && n.attrs['data-path'] === `approvals.nivel.${l.id}`);
      assert.strictEqual(sels.length, 1, `${idioma}: ${l.id}, exactamente un selector de nivel`);
      assert.ok(dentro.includes(sels[0]), `${idioma}: ${l.id}, en la tabla única`);
      assert.deepStrictEqual(valores(sels[0]), ['1', '2', '3'].slice(l.level - 1), `${idioma}: ${l.id}, sólo desde su nivel para arriba`);
    }
    // una de las dos cosas que cubre una firma, en la fila de su firma; lo cubierto sin firma del catálogo, en su fila y
    // sin grupo
    const sel = (id) => nodos().find((n) => n.tag === 'select' && n.attrs['data-path'] === id);
    assert.strictEqual(filaDe(sel('approvals.nivel.save:sensible')).attrs['data-firma-grupo'], 'save,save:sensible', `${idioma}: guardar algo sensible, en la fila de guardar`);
    const suelta = filaDe(sel('approvals.nivel.emergency'));
    assert.strictEqual(suelta.attrs['data-nivel-suelto'], 'emergency', `${idioma}: la emergencia, en su fila`);
    assert.strictEqual(suelta.attrs['data-firma-grupo'], undefined, `${idioma}: sin grupo de firma`);
    // la misma firma con un solo nombre: en una fila que cubre una sola cosa, el selector de nivel se llama como la fila
    const grupos = new Map();
    for (const f of SIG.SIGNATURES.filter((x) => !esRetirada(x.id))) { const k = f.covers.join(','); grupos.set(k, [...(grupos.get(k) || []), f]); }
    for (const [k, fs] of grupos) {
      const cubre = k.split(',');
      const cabeza = fs.find((f) => f.id === k) || fs[0];
      const suNombre = nombre(idioma, 'pantalla.firmaQue.', cabeza.id, cabeza.approves);
      const fila = filas.find((r) => r.attrs['data-firma-grupo'] === k);
      assert.ok(fila, `${idioma}: la fila de ${k}`);
      if (cubre.length !== 1) continue;
      const nivel = p.todo(fila).find((n) => n.tag === 'select' && n.attrs['data-path'] === `approvals.nivel.${cubre[0]}`);
      assert.strictEqual(nivel.attrs['aria-label'], suNombre, `${idioma}: ${k}, el selector de nivel se llama como su fila`);
      const otro = nombre(idioma, 'pantalla.nivelQue.', cubre[0], null);
      if (otro && otro !== suNombre) assert.ok(!p.todo(fila).some((n) => n.textContent === otro), `${idioma}: ${k}, sin un segundo nombre a la vista («${otro}»)`);
    }
    // subir a 2 saca «Delegada» del selector de quién firma de esa fila, sin volver a cargar
    assert.ok(valores(sel('approvals.firma.plan-approval')).includes('delegada'), `${idioma}: la rutina se ofrece para delegar`);
    sel('approvals.nivel.plan-approval').on.change({ target: { value: '2' } });
    // la pantalla se vuelve a dibujar: las filas se leen de nuevo
    const filasNuevas = p.todo(nodos().find((n) => clase(n, 'tabla2') && clase(n, 'firmas'))).filter((n) => n.attrs.role === 'row');
    const fila = filasNuevas.find((r) => p.todo(r).includes(sel('approvals.nivel.plan-approval')));
    assert.strictEqual(fila.attrs['data-firma-grupo'], 'plan-approval', `${idioma}: el nivel y quién firma, en la misma fila`);
    assert.ok(!valores(p.todo(fila).find((n) => n.tag === 'select' && n.attrs['data-path'] === 'approvals.firma.plan-approval')).includes('delegada'), `${idioma}: subida a 2, ya no se ofrece para delegar`);
    // el borrador se lee con el botón en castellano (borradorAlRevisar lo busca por su texto)
    if (idioma === 'es') {
      const b = await borradorAlRevisar(p);
      assert.deepStrictEqual(b.approvals.levels, { 'plan-approval': 2 }, 'el nivel subido se guarda');
      assert.deepStrictEqual(b.approvals.delegated_signing, ['compare-waiver'], 'y sale de lo delegado en el mismo cambio');
    }
  }
});

// la parte con navegador: la tabla única a 1280 y a 390 px, en los dos temas, sin la de niveles y sin desplazarse de costado
test('T78 2.79-Firmas_UnaSolaTablaConNivel @story-2.79 @ac-71 — en el navegador: una tabla de tres columnas, sin la de niveles y sin desplazamiento', { skip: SIN_PLAYWRIGHT, timeout: 180000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  const SERVER = require(path.join(ROOT, 'scripts', 'site', 'server.js'));
  const sitio = SERVER.crearSitioDemo({ env: { SITE_DEMO: '1' }, dir: tmp('demo-tabla-unica-'), log: () => {} });
  await sitio.iniciar();
  await new Promise((r) => sitio.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${sitio.server.address().port}`;
  const navegador = await PLAYWRIGHT.chromium.launch();
  try {
    for (const [ancho, tema] of [[1280, 'light'], [1280, 'dark'], [390, 'light'], [390, 'dark']]) {
      const ctx = await navegador.newContext({ viewport: { width: ancho, height: 900 }, colorScheme: tema });
      const page = await ctx.newPage();
      await page.goto(`${base}/configuracion#seccion-aprobaciones`);
      await page.locator('.tabla2.firmas').first().waitFor({ state: 'attached', timeout: 60000 });
      await page.locator('#seccion-aprobaciones').scrollIntoViewIfNeeded();
      const m = await page.evaluate(() => ({
        cab: [...document.querySelectorAll('.tabla2.firmas [role=columnheader]')].filter((x) => x.getBoundingClientRect().height > 0).map((x) => Math.round(x.getBoundingClientRect().top)),
        niveles: document.querySelectorAll('.tabla2.niveles').length,
        selectores: document.querySelectorAll('.tabla2.firmas select[data-path^="approvals.nivel."]').length,
        ancho: document.documentElement.scrollWidth,
        vista: document.documentElement.clientWidth,
      }));
      assert.strictEqual(m.niveles, 0, `${ancho} ${tema}: sin la tabla de niveles aparte`);
      assert.ok(m.selectores > 0, `${ancho} ${tema}: los selectores de nivel, en la tabla de firmas`);
      assert.ok(m.ancho <= m.vista, `${ancho} ${tema}: la página mide ${m.ancho} de ancho contra ${m.vista} visibles`);
      if (ancho === 1280) {
        assert.strictEqual(m.cab.length, 3, `${tema}: tres encabezados a la vista`);
        assert.strictEqual(new Set(m.cab).size, 1, `${tema}: en columnas, a la misma altura (${m.cab})`);
      }
      await ctx.close();
    }
  } finally {
    await navegador.close();
    await sitio.cerrar();
  }
});

test('ContextNotice_EditableOnSite @story-7.54 @ac-3 — el umbral del aviso de contexto se edita en team-repos.json, con su campo, su validación y su texto', async () => {
  // 🔴 rojo: la sección no existe, no tiene su campo, no está en «Avisos», o un valor fuera de rango pasa sin motivo.
  const s = ORG.seccionPorId('contexto');
  assert.ok(s, 'hay una sección del aviso de contexto');
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['Aviso de contexto', 'team-repos.json', 'perfil', 'team-repos.js', ['context_notice'], 'repos']);
  const rev = (cn) => ORG.revisar({ seccion: 'contexto', texto: ORG.formatJson(TR_BASE), borrador: { context_notice: cn }, lectores: { 'team-repos.js': TR } });
  const bien = rev({ tokens: 250000 });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.deepStrictEqual(JSON.parse(bien.texto), { ...TR_BASE, context_notice: { tokens: 250000 } }, 'el resto del archivo igual');
  for (const n of [50000, 950000, '300000']) {
    const malo = rev({ tokens: n });
    assert.strictEqual(malo.ok, false, `tokens ${JSON.stringify(n)}`);
    assert.deepStrictEqual(malo.problems.map((p) => p.path), ['context_notice.tokens']);
  }
  // el perfil tiene que pedir la versión del lector que conoce la clave
  assert.ok(ORG.CONTEXT_NOTICE_SINCE && ORG.versionAtLeast(ORG.CONTEXT_NOTICE_SINCE, ORG.ESTIMATES_SINCE));
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, context_notice: { tokens: 250000 } }).version, ORG.CONTEXT_NOTICE_SINCE);
  // el campo está en la pantalla, en «Avisos y la noche», con su texto
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('contexto', { repo: 'perfil', borrador: {} })] });
  const caja = r.creados.filter((n) => n.attrs.id === 'seccion-contexto').pop();
  const hallados = []; const walk = (x) => { if (x.tag === 'input' && x.attrs['data-path'] === 'context_notice.tokens') hallados.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
  assert.strictEqual(hallados.length, 1, 'la sección trae el campo del umbral');
  assert.strictEqual(r.panelDe('seccion-contexto').attrs.id, 'pestana-avisos');
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.ok(TEXTOS['pantalla.avisoDeContexto'] && TEXTOS['pantalla.avisoDeContextoAyuda'] && TEXTOS['pantalla.avisoDeContextoCampo'], 'los textos de la sección');
});

test('DeepReviewDefault_EditableOnSite_NoOff @story-7.54 @ac-6 — la política del pase adversarial se elige en el sitio, con dos valores y sin off', async () => {
  // 🔴 rojo: la sección no existe, el selector ofrece «off», o un off se propone sin el motivo de la firma.
  const s = ORG.seccionPorId('paseAdversarial');
  assert.ok(s, 'hay una sección del pase adversarial');
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['Revisión a fondo', 'team-repos.json', 'perfil', 'team-repos.js', ['deep_review'], 'repos']);
  const rev = (dr) => ORG.revisar({ seccion: 'paseAdversarial', texto: ORG.formatJson(TR_BASE), borrador: { deep_review: dr }, lectores: { 'team-repos.js': TR } });
  for (const v of ['always', 'auto']) {
    const bien = rev({ default: v });
    assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
    assert.deepStrictEqual(JSON.parse(bien.texto), { ...TR_BASE, deep_review: { default: v } });
  }
  const off = rev({ default: 'off' });
  assert.strictEqual(off.ok, false, 'un off no se propone');
  assert.match(off.problems.map((p) => p.message).join(' '), /firma/);
  assert.ok(ORG.DEEP_REVIEW_SINCE && ORG.versionAtLeast(ORG.DEEP_REVIEW_SINCE, ORG.ESTIMATES_SINCE));
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, deep_review: { default: 'always' } }).version, ORG.DEEP_REVIEW_SINCE);
  // el selector: vacío (de fábrica), always y auto; nunca off
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('paseAdversarial', { repo: 'perfil', borrador: {} })] });
  const caja = r.creados.filter((n) => n.attrs.id === 'seccion-paseAdversarial').pop();
  const selects = []; const walk = (x) => { if (x.tag === 'select' && x.attrs['data-path'] === 'deep_review.default') selects.push(x); (x.hijos || []).forEach(walk); }; walk(caja);
  assert.strictEqual(selects.length, 1, 'la sección trae el selector');
  const valores = selects[0].hijos.filter((h) => h.tag === 'option').map((o) => (o.attrs.value !== undefined ? o.attrs.value : o.value));
  assert.deepStrictEqual(valores, ['', 'always', 'auto'], 'dos valores y el de fábrica; sin off');
  assert.strictEqual(r.panelDe('seccion-paseAdversarial').attrs.id, 'pestana-merge');
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.ok(TEXTOS['pantalla.paseAdversarialTitulo'] && TEXTOS['pantalla.paseAdversarialAyuda'], 'los textos de la sección');
});

// ── la revisión de la semana se configura desde el sitio ─────────────────────────────────────────────────────────────
const SEC_WR = (extra = {}) => SEC('revisionSemanal', Object.assign({ repo: 'perfil', borrador: {} }, extra));
const WR_PATHS = ['weekly_review.enabled', 'weekly_review.budget_usd', 'weekly_review.max_chars'];

test('RevisionSemanal_SeccionConSusTresCampos @story-2.58 @ac-1 — la sección muestra sus tres campos, con los valores del archivo o vacíos', async () => {
  // 🔴 rojo: la sección no existe, le falta un campo, o no muestra lo que dice el archivo.
  const s = ORG.seccionPorId('revisionSemanal');
  assert.ok(s, 'hay una sección de la revisión de la semana');
  assert.deepStrictEqual([s.titulo, s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['Revisión de la semana', 'team-repos.json', 'perfil', 'team-repos.js', ['weekly_review'], 'repos']);
  // sin la clave: los tres campos, vacíos
  const vacia = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC_WR()] });
  const camposVacios = nodosDe(vacia, 'revisionSemanal', (x) => WR_PATHS.includes(x.attrs['data-path']));
  assert.deepStrictEqual(camposVacios.map((x) => x.attrs['data-path']).sort(), [...WR_PATHS].sort(), 'los tres campos');
  for (const c of camposVacios.filter((x) => x.tag === 'input')) assert.strictEqual(c.attrs.value, '', `${c.attrs['data-path']} vacío`);
  assert.strictEqual(camposVacios.find((x) => x.attrs['data-path'] === 'weekly_review.enabled').value, '', 'sin la clave: «de fábrica»');
  // con la clave: los valores del archivo
  const llena = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('cobertura'), SEC_WR({ borrador: { weekly_review: { enabled: false, budget_usd: 2.5, max_chars: 300000 } } })] });
  const valor = (p) => nodosDe(llena, 'revisionSemanal', (x) => x.attrs['data-path'] === p).pop();
  assert.strictEqual(valor('weekly_review.budget_usd').attrs.value, '2.5');
  assert.strictEqual(valor('weekly_review.max_chars').attrs.value, '300000');
  assert.strictEqual(valor('weekly_review.enabled').value, 'false', 'el selector muestra «apagada»');
  // en «Reglas de merge»
  const panel = llena.panelDe('seccion-revisionSemanal');
  assert.strictEqual((panel || { attrs: {} }).attrs.id, 'pestana-merge');
  const orden = []; const walk = (x) => { if (/^seccion-/.test(x.attrs.id || '')) orden.push(x.attrs.id); (x.hijos || []).forEach(walk); }; walk(panel);
  assert.strictEqual(orden[orden.indexOf('seccion-cobertura') + 1], 'seccion-revisionSemanal');
});

// todos los textos de la sección, en los dos idiomas, y el renglón de cada guía: las reglas recorren la clase entera
const WR_TEXTOS = () => {
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const claves = Object.keys(TEXTOS).filter((k) => /^pantalla\.revisionSemanal/.test(k) || k === 'pantalla.para.revisionSemanal');
  return { TEXTOS, claves, textos: claves.flatMap((k) => ['es', 'en'].map((idioma) => ({ k, idioma, t: TEXTOS[k][idioma] || '' }))) };
};
const WR_GUIA = (archivo, titulo) => {
  const g = fs.readFileSync(path.join(ROOT, 'guides', archivo), 'utf8');
  const desde = g.indexOf(`- **${titulo}**`);
  assert.ok(desde >= 0, `${archivo} nombra la sección`);
  const hasta = g.indexOf('\n- **', desde + 1);
  return g.slice(desde, hasta < 0 ? undefined : hasta);
};
// los límites salen de los mensajes del lector, no copiados: un número suelto en las tres grafías (10000, 10.000, 10,000)
const WR_LIMITES = () => TR.weeklyReviewProblems({ budget_usd: 0, max_chars: 10 })
  .flatMap((p) => (p.message.replace(/\(es [^)]*\)/, '').match(/\d+/g) || []).map(Number)).filter((n) => n > 0);
const WR_GRAFIAS = (n) => [String(n), n.toLocaleString('de-DE'), n.toLocaleString('en-US')];
const WR_REPITE_LIMITE = (t) => WR_LIMITES().flatMap(WR_GRAFIAS)
  .find((g) => new RegExp(`(?<![\\d.,])${g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\d.,])`).test(t));
// en castellano «merge» no va en ninguna forma; en inglés «merged» sí, «merge» y «merges» como palabra no
const WR_MERGE = { es: /\bmerge\w*/i, en: /\bmerges?\b/i };

test('RevisionSemanal_ValorFueraDeRango_NoSePropone @story-2.58 @ac-2 — un valor que el lector rechaza se marca en su campo y no se propone', async () => {
  // 🔴 rojo: el valor pasa, o el campo no muestra el mensaje del lector.
  const rev = (wr) => ORG.revisar({ seccion: 'revisionSemanal', texto: ORG.formatJson(TR_BASE), borrador: { weekly_review: wr }, lectores: { 'team-repos.js': TR } });
  const bien = rev({ enabled: true, budget_usd: 3, max_chars: 200000 });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.deepStrictEqual(JSON.parse(bien.texto), { ...TR_BASE, weekly_review: { enabled: true, budget_usd: 3, max_chars: 200000 } }, 'el resto del archivo igual');
  const malo = rev({ budget_usd: 0, max_chars: 10 });
  assert.strictEqual(malo.ok, false);
  assert.ok(!malo.texto, 'no arma el pedido');
  assert.deepStrictEqual(malo.problems.map((p) => p.path).sort(), ['weekly_review.budget_usd', 'weekly_review.max_chars']);
  const delLector = TR.weeklyReviewProblems({ budget_usd: 0, max_chars: 10 });
  assert.deepStrictEqual(malo.problems.map((p) => p.message).sort(), delLector.map((p) => p.message).sort(), 'el mensaje es el del lector');
  // en la pantalla, cada campo con su mensaje
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC_WR({ borrador: { weekly_review: { budget_usd: 0, max_chars: 10 } }, problems: malo.problems })] });
  for (const p of ['weekly_review.budget_usd', 'weekly_review.max_chars']) {
    const input = nodosDe(r, 'revisionSemanal', (x) => x.tag === 'input' && x.attrs['data-path'] === p).pop();
    assert.strictEqual(input.attrs.class, 'bad', `${p} marcado`);
    const msg = malo.problems.find((x) => x.path === p).message;
    assert.ok(nodosDe(r, 'revisionSemanal', (x) => x.attrs.class === 'err' && x.textContent === msg).length, `${p} con el mensaje del lector`);
  }
  // los rangos los dice el lector al revisar: ningún texto de la sección, en ningún idioma, los repite
  assert.deepStrictEqual(WR_LIMITES(), [100, 10000, 2000000], 'los límites, leídos de los mensajes del lector');
  const { TEXTOS, textos } = WR_TEXTOS();
  for (const { k, idioma, t } of textos) {
    assert.strictEqual(WR_REPITE_LIMITE(t), undefined, `${k} (${idioma}) repite un límite del lector: ${t}`);
    assert.doesNotMatch(t, /más de 0 a|more than 0, up to/i, `${k} (${idioma})`);
  }
  // los dos campos, en los dos idiomas, sí dicen su valor de fábrica
  for (const idioma of ['es', 'en']) {
    assert.match(TEXTOS['pantalla.revisionSemanalTopeDeFabrica'][idioma], /(?<![\d.,])5(?![\d.,])/, `tope (${idioma})`);
    assert.match(TEXTOS['pantalla.revisionSemanalMaterialDeFabrica'][idioma], /(?<![\d.,])600[.,]?000(?![\d.,])/, `material (${idioma})`);
  }
  for (const [archivo, titulo] of [['organization-site.md', 'Revisión de la semana'], ['organization-site.en.md', 'Weekly review']]) {
    assert.strictEqual(WR_REPITE_LIMITE(WR_GUIA(archivo, titulo)), undefined, `${archivo} repite un límite del lector`);
  }
  // dónde está el problema, con el nombre de su campo: el tope de material no se llama como el largo de las respuestas
  const donde = await pantallaConPestanas({ secciones: TODAS.map((id) => SEC(id, id === 'sitio' ? { problems: [
    { path: 'weekly_review.max_chars', message: 'x', sinCampo: true },
    { path: 'response.max_chars', message: 'y', sinCampo: true },
    { path: 'weekly_review.enabled', message: 'z', sinCampo: true },
    { path: 'wait_notice.enabled', message: 'w', sinCampo: true },
    { path: 'weekly_review.constructor', message: 'v', sinCampo: true },
  ] } : {})) });
  const lineas = []; const walk = (n) => { if (n.textContent) lineas.push(n.textContent); (n.hijos || []).forEach(walk); }; walk(donde.panelDe('seccion-sitio'));
  const err = lineas.filter((t) => / › /.test(t)).join('\n');
  assert.match(err, /Revisión de la semana › Tope de material, en caracteres: x/, err);
  assert.match(err, /› Largo máximo de cada respuesta, en caracteres: y/, err);
  // las dos llaves que se llaman «enabled» también tienen su nombre de pantalla: nunca «enabled» suelto
  assert.match(err, /Revisión de la semana › Prendida: z/, err);
  assert.match(err, /aviso de espera › Si el aviso de espera corre: w/, err);
  assert.doesNotMatch(err, /enabled/, err);
  // una clave que se llama como un método de los objetos se muestra con su nombre, no con lo heredado
  assert.match(err, /Revisión de la semana › «constructor»: v/, err);
  // la tabla de nombres no repite claves: una clave repetida pisa en silencio a la otra
  const fuente = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'org-config.js'), 'utf8');
  const desde = fuente.indexOf('var PALABRAS = {');
  const tabla = fuente.slice(desde, fuente.indexOf('\n  };', desde));
  // con texto traducido (`T(…)`) o con texto fijo (`ado: 'Azure DevOps'`)
  const clavesDe = (t) => [...t.matchAll(/(?:^|[{,\s])'?([A-Za-z_][\w.]*)'?\s*:\s*(?:T\(|['"])/g)].map((m) => m[1]);
  const claves = clavesDe(tabla);
  assert.ok(claves.length > 50, `la tabla de nombres se leyó entera (${claves.length})`);
  assert.ok(claves.includes('ado'), 'las de texto fijo también se leen');
  const ejemplo = clavesDe("{ ado: 'Azure DevOps', site: T('pantalla.elSitio'), ado: 'Otro' }");
  assert.deepStrictEqual(ejemplo.filter((k, i) => ejemplo.indexOf(k) !== i), ['ado'], 'una repetida con texto fijo se ve');
  assert.deepStrictEqual(claves.filter((k, i) => claves.indexOf(k) !== i), [], 'sin claves repetidas en la tabla de nombres');
});

test('RevisionSemanal_VacioEsPorDefecto @story-2.58 @ac-3 — vaciar un campo saca su subclave; vaciar los tres saca weekly_review', async () => {
  // 🔴 rojo: un campo vacío queda escrito, o queda `weekly_review: {}` en el archivo.
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC_WR({ borrador: { weekly_review: { enabled: false, budget_usd: 2, max_chars: 300000 } } })] });
  const nodo = (pred) => nodosDe(r, 'revisionSemanal', pred).pop();
  const escribir = (p, v) => nodo((x) => x.tag === 'input' && x.attrs['data-path'] === p).on.input({ target: { value: v } });
  const elegir = (v) => nodo((x) => x.tag === 'select' && x.attrs['data-path'] === 'weekly_review.enabled').on.change({ target: { value: v } });
  const revisar = async () => {
    nodo((x) => x.tag === 'button' && x.textContent === 'Revisar cambios').on.click();
    for (let i = 0; i < 10; i++) await new Promise((x) => setImmediate(x));
    return r.llamadas.filter((l) => /revisar/.test(l.ruta)).pop().cuerpo.borrador;
  };
  escribir('weekly_review.budget_usd', '');
  assert.deepStrictEqual((await revisar()).weekly_review, { enabled: false, max_chars: 300000 }, 'sale sólo budget_usd');
  escribir('weekly_review.max_chars', '');
  elegir('');
  assert.strictEqual((await revisar()).weekly_review, undefined, 'sin subclaves, sin weekly_review');
});

test('RevisionSemanal_PideSuVersion @story-2.58 @ac-4 — con weekly_review en el archivo, el perfil pide la versión de la 1.27', () => {
  // 🔴 rojo: la clave no pide versión, o pide una inventada.
  assert.strictEqual(ORG.WEEKLY_REVIEW_SINCE, '2026.10.19.20', 'la etiqueta del merge de la 1.27 en el público');
  assert.strictEqual(ORG.versionQuePide({ ...TR_BASE, weekly_review: { enabled: false } }).version, ORG.WEEKLY_REVIEW_SINCE);
});

test('RevisionSemanal_TextosYGuia @story-2.58 @ac-5 @ac-6 — los textos en castellano y en inglés, y las dos guías nombran la sección', () => {
  // 🔴 rojo: falta un texto o un idioma, o una guía no nombra la sección.
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const claves = Object.keys(TEXTOS).filter((k) => /^pantalla\.revisionSemanal/.test(k));
  assert.ok(claves.length >= 6, `título, ayuda, tres campos y sus valores de fábrica (hay ${claves.length})`);
  for (const k of [...claves, 'pantalla.para.revisionSemanal']) {
    assert.ok(TEXTOS[k] && TEXTOS[k].es && TEXTOS[k].en, `${k} en los dos idiomas`);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.md'), 'utf8'), /\*\*Revisión de la semana\*\*/);
  assert.match(fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.en.md'), 'utf8'), /\*\*Weekly review\*\*/);
  // en palabras llanas: ningún texto ni renglón de guía dice «merge», con la regla de cada idioma
  for (const { k, idioma, t } of WR_TEXTOS().textos) assert.doesNotMatch(t, WR_MERGE[idioma], `${k} (${idioma})`);
  assert.match(TEXTOS['pantalla.revisionSemanalAyuda'].es, /los trabajos sumados/);
  assert.match(TEXTOS['pantalla.revisionSemanalAyuda'].en, /merged work/);
  const guiaEs = WR_GUIA('organization-site.md', 'Revisión de la semana');
  const guiaEn = WR_GUIA('organization-site.en.md', 'Weekly review');
  assert.doesNotMatch(guiaEs, WR_MERGE.es, 'la guía en castellano');
  assert.match(guiaEs, /los trabajos sumados/);
  assert.doesNotMatch(guiaEn, WR_MERGE.en, 'la guía en inglés');
  assert.match(guiaEn, /merged work/);
});

const textosDe = (raiz) => { const out = []; const walk = (x) => { if (x.textContent) out.push(x.textContent); if (x.attrs && x.attrs.text) out.push(x.attrs.text); (x.hijos || []).forEach((h) => { if (typeof h === 'string') out.push(h); else walk(h); }); }; walk(raiz); return out; };

test('Regresion_OficinasEnConfiguracion_AprobarYDarDeBaja @story-8.171 @ac-9 — quien mantiene decide con la API y sin pedido al repo', async () => {
  // 🔴 rojo: la ruta no existe, un dev puede decidir, se aprueba sin la huella del buzón, o la baja no queda.
  const { crearLlaves } = require(path.join(ROOT, 'scripts', 'site', 'machine-keys.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llaves-'));
  const llaves = crearLlaves({ dataDir: dir });
  const clave = crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x;
  const publicKey = Buffer.from(clave, 'base64url').toString('base64');
  const fingerprint = crypto.createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex');
  assert.strictEqual(llaves.pedir({ publicKey, fingerprint, nombre: 'pista', direccion: '10.0.0.1' }).status, 202);
  const machines = { 'maq-a': { person: DEV, reported_sha256: crypto.createHash('sha256').update(DEV).digest('hex'), confirmed_by: LEAD, confirmed_on: '2026-10-01' } };
  const conf = opsBase({ people: { machines } });
  conf.site = { ...conf.site, mailbox: { provider: 'azure-blob', account: 'cuentax', container: 'runs' } };
  const fuentes = fuentesCon({ ops: clon({ 'operations.json': conf }), config: conf, informados: H.informados({ 'maq-a': DEV }) });
  let huellas = { medido: true, carpetas: {} };
  fuentes.huellas = () => huellas;
  await conPestana({ fuentes, opciones: { llaves } }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD);
    const tok = await token(lead);
    const vista = async () => JSON.parse((await h.pedir('/api/config', { cookie: lead })).texto).secciones.find((s) => s.id === 'personas').extras.oficinas;
    let of = await vista();
    assert.strictEqual(of.pedidos[0].situacion, 'esperando_huella');
    assert.strictEqual(of.pedidos[0].huella.length, 19, 'la huella en grupos de cuatro');
    assert.strictEqual(of.sinDisco, true, 'sin SITE_DATA_DIR lo dice');
    const accion = async (cuerpo) => JSON.parse((await escribir('/api/config/oficinas', lead, tok, cuerpo)).texto);
    // sin la huella por el buzón no se aprueba
    const antes = await accion({ accion: 'approve', fingerprint });
    assert.strictEqual(antes.ok, false);
    assert.match(antes.message, /la máquina todavía no dejó la huella con sus ejecuciones/);
    huellas = { medido: true, carpetas: { 'maq-a': { huellas: [fingerprint], llena: false } } };
    of = await vista();
    assert.strictEqual(of.pedidos[0].situacion, 'listo');
    assert.strictEqual(of.pedidos[0].maquina, 'maq-a');
    const ok = await accion({ accion: 'approve', fingerprint });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok));
    assert.deepStrictEqual(ok.oficinas.pedidos, []);
    assert.strictEqual(ok.oficinas.maquinas[0].maquina, 'maq-a');
    assert.strictEqual((await accion({ accion: 'disable', maquina: 'maq-a' })).oficinas.maquinas[0].deBaja, true);
    assert.strictEqual((await accion({ accion: 'reactivate', maquina: 'maq-a' })).oficinas.maquinas[0].deBaja, false);
    // la marca: sin marca lo dice, y con marca la borra
    assert.match((await accion({ accion: 'clear_mark', maquina: 'maq-a' })).message, /no tiene la marca/);
    for (let i = 0; i < 11; i += 1) llaves.anotarDesplazamiento('maq-a');
    assert.strictEqual((await vista()).maquinas[0].copiada, true);
    assert.strictEqual((await accion({ accion: 'clear_mark', maquina: 'maq-a' })).oficinas.maquinas[0].copiada, false);
    // retirar la clave: la máquina deja de tener oficina, y dos veces lo dice
    const retirada = await accion({ accion: 'revoke', maquina: 'maq-a' });
    assert.strictEqual(retirada.ok, true, JSON.stringify(retirada));
    assert.deepStrictEqual(retirada.oficinas.maquinas, []);
    assert.match((await accion({ accion: 'revoke', maquina: 'maq-a' })).message, /no tiene una clave aprobada/);
    // confirmar una huella en conflicto, y rechazar un pedido
    const clavePedido = () => {
      const pk = Buffer.from(crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
      const fp = crypto.createHash('sha256').update(Buffer.from(pk, 'base64')).digest('hex');
      assert.strictEqual(llaves.pedir({ publicKey: pk, fingerprint: fp, nombre: 'otra', direccion: '10.0.0.2' }).status, 202);
      return fp;
    };
    const f1 = clavePedido(); const f2 = clavePedido();
    huellas = { medido: true, carpetas: { 'maq-a': { huellas: [f1, f2], llena: false } } };
    assert.strictEqual((await vista()).pedidos.find((p) => p.fingerprint === f1).situacion, 'conflicto');
    const vista1 = await accion({ accion: 'confirm', fingerprint: f1 });
    assert.strictEqual(vista1.oficinas.pedidos.find((p) => p.fingerprint === f1).situacion, 'listo');
    const sinF2 = await accion({ accion: 'reject', fingerprint: f2 });
    assert.strictEqual(sinF2.ok, true);
    assert.ok(!sinF2.oficinas.pedidos.some((p) => p.fingerprint === f2));
    // una acción que no existe, y un dev
    assert.strictEqual((await escribir('/api/config/oficinas', lead, tok, { accion: 'borrar_todo' })).status, 400);
    const dev = await entrar(DEV);
    assert.strictEqual((await h.pedir('/api/config/oficinas', { method: 'POST', cookie: dev, body: '{}', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1', 'x-site-token': tok } })).status, 403);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Regresion_PantallaDeOficinas_ConLosTextosDeLaMaqueta @story-8.171 @ac-9 — lo que aprobó el dueño', async () => {
  const oficinas = {
    conBuzon: true, sinDisco: false,
    pedidos: [
      { fingerprint: 'a'.repeat(64), huella: 'aaaa-aaaa-aaaa-aaaa', nombre: 'pista', situacion: 'listo', maquina: 'maquina-a', person: DEV },
      { fingerprint: 'b'.repeat(64), huella: 'bbbb-bbbb-bbbb-bbbb', nombre: 'maquina-c', situacion: 'esperando_huella', maquina: null, person: null },
      { fingerprint: 'c'.repeat(64), huella: 'cccc-cccc-cccc-cccc', nombre: 'x', situacion: 'conflicto', maquina: 'maquina-b', person: DEV },
    ],
    maquinas: [
      { maquina: 'maquina-f', person: DEV, fingerprint: 'f'.repeat(64), ultimaConexion: 1, conectada: true, deBaja: false, copiada: false, masNueva: false },
      { maquina: 'maquina-g', person: DEV, ultimaConexion: 1, conectada: false, deBaja: false, copiada: true, masNueva: false },
      { maquina: 'maquina-h', person: DEV, ultimaConexion: 1, conectada: false, deBaja: true, copiada: false, masNueva: false },
      { maquina: 'maquina-i', person: DEV, ultimaConexion: 1, conectada: true, deBaja: false, copiada: false, masNueva: true },
    ],
  };
  const r = await pantallaConPestanas({ secciones: TODAS.map((id) => (id === 'personas' ? SEC(id, { extras: { oficinas } }) : SEC(id))) });
  const caja = r.creados.filter((n) => n.attrs.id === 'seccion-personas').pop();
  const textos = textosDe(caja).join(' | ');
  for (const t of ['La oficina de cada máquina', 'Solicitudes de alta', 'Máquinas con oficina', 'Retirar esta clave', 'Aprobar', 'Rechazar', 'Es la que vio el dev', 'Dar de baja', 'Reactivar', 'Borrar la marca', 'Posible clave copiada', 'Conectada', 'De baja', 'Dice llamarse «maquina-c»', 'El sitio todavía no leyó la huella de esta máquina: la lee en su próxima pasada', 'Conflicto: confirmá la huella con el dev', 'Nada: la máquina dejó la misma huella con sus ejecuciones']) assert.ok(textos.includes(t), `falta «${t}»`);
  assert.ok(textos.includes('Más nueva que el sitio'));
  // sin pedidos y sin buzón
  const vacia = await pantallaConPestanas({ secciones: TODAS.map((id) => (id === 'personas' ? SEC(id, { extras: { oficinas: { conBuzon: false, sinDisco: true, pedidos: [], maquinas: [] } } }) : SEC(id))) });
  const t2 = textosDe(vacia.creados.filter((n) => n.attrs.id === 'seccion-personas').pop()).join(' | ');
  for (const t of ['No hay solicitudes de alta.', 'Este sitio no sabe dónde dejan sus ejecuciones las máquinas', 'Este sitio no tiene disco propio']) assert.ok(t2.includes(t), `falta «${t}»`);
});

test('T52 Sitio_DiceCuandoRelee_YLaSubidaDiceLaHuella @story-8.171 @ac-29 — «esperando la huella» dice cuándo vuelve a mirar el buzón', async () => {
  // 🔴 rojo: el pedido dice «esperando» aunque la huella ya esté en el buzón y sólo falte la relectura, sin decir cuándo.
  const proxima = Date.parse('2026-11-03T22:15:00.000Z');
  const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const oficinas = { conBuzon: true, sinDisco: false, proximaLectura: proxima, maquinas: [], pedidos: [{ fingerprint: 'b'.repeat(64), huella: 'bbbb-bbbb-bbbb-bbbb', nombre: 'maquina-c', situacion: 'esperando_huella', maquina: null, person: null }] };
  const r = await pantallaConPestanas({ secciones: TODAS.map((id) => (id === 'personas' ? SEC(id, { extras: { oficinas } }) : SEC(id))) });
  const textos = textosDe(r.creados.filter((n) => n.attrs.id === 'seccion-personas').pop()).join(' | ');
  assert.ok(textos.includes(`la próxima lectura, a las ${hhmm(proxima)}`), textos);
  // sin la hora (un sitio que todavía no programó la lectura), el texto de siempre, sin hora inventada
  const sin = await pantallaConPestanas({ secciones: TODAS.map((id) => (id === 'personas' ? SEC(id, { extras: { oficinas: { ...oficinas, proximaLectura: null } } }) : SEC(id))) });
  assert.ok(!textosDe(sin.creados.filter((n) => n.attrs.id === 'seccion-personas').pop()).join(' | ').includes('la próxima lectura'));
  // el sitio la saca de su lectura programada del buzón
  const { crearFuentes } = require(path.join(ROOT, 'scripts', 'site', 'sources.js'));
  assert.strictEqual(typeof crearFuentes, 'function');
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'sources.js'), 'utf8'), /proximaLectura: \(\) =>/);
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'tabs', 'config.js'), 'utf8'), /proximaLectura: typeof fuentes\.proximaLectura === 'function'/);
});

test('T53 Botones_ConEspacio @story-8.171 @ac-30 — los botones de una fila de oficinas van separados', () => {
  // 🔴 rojo: «Dar de baja» y «Retirar esta clave» salen pegados.
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  // con su elemento: en Ejecuciones «tabla» es la caja que envuelve la tabla (site-guide.test.js, T13)
  const regla = /(?:^|\n)table\.tabla td > \.acc\{([^}]*)\}/.exec(css);
  assert.ok(regla, 'una regla para la fila de botones de una tabla');
  const gap = /(?:^|;)gap:(\d+)px/.exec(regla[1]);
  assert.ok(gap && Number(gap[1]) >= 8, `al menos 8 px entre botones: ${regla[1]}`);
  assert.match(regla[1], /display:inline-flex/);
  // en Configuración manda una regla más específica: es la que da el espacio que de verdad queda
  const enConfig = /(?:^|\n)#config-app \.tabla \.acc\{([^}]*)\}/.exec(css);
  assert.ok(enConfig, 'la regla de Configuración');
  const gapConfig = /(?:^|;)gap:(\d+)px/.exec(enConfig[1]);
  assert.ok(gapConfig && Number(gapConfig[1]) >= 8, `en Configuración, también al menos 8 px: ${enConfig[1]}`);
  const pantalla = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'org-config.js'), 'utf8');
  assert.ok((pantalla.match(/var acciones = el\('span', \{ class: 'acc' \}\);/g) || []).length >= 2, 'los pedidos y las máquinas usan esa fila');
});

// ── las revisiones automáticas se configuran desde el sitio ────────────────────────────────────────────────────────
const RA_TEXTOS = (prefijo) => {
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  return Object.keys(TEXTOS).filter((k) => k.startsWith(prefijo)).map((k) => [k, TEXTOS[k]]);
};
const controlesDe = (r, id) => nodosDe(r, id, (x) => (x.tag === 'select' || x.tag === 'input') && x.attrs['data-path']).map((x) => x.attrs['data-path']);
const opcionesRA = (r, id, p) => {
  const s = nodosDe(r, id, (x) => x.tag === 'select' && x.attrs['data-path'] === p).pop();
  return s ? s.hijos.filter((h) => h.tag === 'option').map((o) => (o.attrs.value !== undefined ? o.attrs.value : o.value)) : null;
};
const revisarCon = (seccion, borrador) => ORG.revisar({ seccion, texto: ORG.formatJson(TR_BASE), borrador, lectores: { 'team-repos.js': TR } });

test('SiteConfig_LaSeccionDelRevisor (T9) @story-8.221 @ac-9 — el revisor, el orden, el comando propio y los verificadores', async () => {
  const s = ORG.seccionPorId('conQueRevisa');
  assert.ok(s, 'hay una sección «Con qué corre la revisión»');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves], ['team-repos.json', 'perfil', 'team-repos.js', ['review_runner']]);
  const pantalla = (borrador) => pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('conQueRevisa', { repo: 'perfil', borrador })] });
  const vacia = await pantalla({});
  assert.deepStrictEqual(controlesDe(vacia, 'conQueRevisa').sort(), ['review_runner.first', 'review_runner.verifiers'], 'sin custom, sin el comando propio');
  assert.deepStrictEqual(opcionesRA(vacia, 'conQueRevisa', 'review_runner.verifiers'), ['', 'per_lens', 'per_finding']);
  assert.deepStrictEqual(opcionesRA(vacia, 'conQueRevisa', 'review_runner.first'), ['', 'claude', 'codex', 'cursor', 'claude-ollama', 'custom']);
  const conCustom = await pantalla({ review_runner: { order: ['custom', 'claude'], custom_command: 'mi-revisor' } });
  assert.ok(controlesDe(conCustom, 'conQueRevisa').includes('review_runner.custom_command'), 'con custom, el comando propio');
  assert.deepStrictEqual(nodosDe(conCustom, 'conQueRevisa', (x) => x.tag === 'input' && /^review_runner\.order\.\d+$/.test(x.attrs['data-path'] || '')).map((x) => x.attrs.value), ['custom', 'claude'], 'la lista del orden');
  const bien = revisarCon('conQueRevisa', { review_runner: { order: ['codex', 'claude'], verifiers: 'per_lens' } });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.deepStrictEqual(JSON.parse(bien.texto).review_runner, { order: ['codex', 'claude'], verifiers: 'per_lens' });
  assert.strictEqual(revisarCon('conQueRevisa', { review_runner: { order: ['custom'] } }).ok, false, 'custom sin comando no se propone');
  assert.strictEqual(conCustom.panelDe('seccion-conQueRevisa').attrs.id, 'pestana-merge');
  for (const [k, t] of RA_TEXTOS('pantalla.conQueRevisa')) assert.ok(t.es && t.en, `${k} en los dos idiomas`);
  const para = RA_TEXTOS('pantalla.para.conQueRevisa');
  assert.ok(para.length && /Para qué/.test(para[0][1].es) && /What for/.test(para[0][1].en), 'su «Para qué»');
});

test('SiteConfig_LaSeccionDeLaRevisionDelPlan (T28) @story-8.221 @ac-22 — siete controles, el JSON que acepta el lector y el valor malo', async () => {
  const s = ORG.seccionPorId('revisionDelPlan');
  assert.ok(s, 'hay una sección «Revisión del plan»');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves], ['team-repos.json', 'perfil', 'team-repos.js', ['plan_review']]);
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('revisionDelPlan', { repo: 'perfil', borrador: { plan_review: { lenses: ['suposicion-falsa'] } } })] });
  // `routine_approval` reemplaza a la fila de `coordinator_approves`, que queda como nombre viejo en el lector
  const siete = ['plan_review.delicate', 'plan_review.routine', 'plan_review.routine_owner_away', 'plan_review.routine_approval', 'plan_review.rejected_reaches_owner', 'plan_review.owner_away_minutes', 'plan_review.lenses.0'];
  for (const p of siete) assert.ok(nodosDe(r, 'revisionDelPlan', (x) => x.attrs['data-path'] === p).length, `el control ${p}`);
  assert.deepStrictEqual(opcionesRA(r, 'revisionDelPlan', 'plan_review.routine'), ['', 'always', 'ask', 'never']);
  // @story-8.267 @ac-18: quién aprueba un plan de rutina revisado, con su valor de fábrica
  assert.deepStrictEqual(opcionesRA(r, 'revisionDelPlan', 'plan_review.routine_approval'), ['', 'review', 'person']);
  assert.ok(!nodosDe(r, 'revisionDelPlan', (x) => x.attrs['data-path'] === 'plan_review.coordinator_approves').length, 'la fila vieja sigue en la pestaña');
  const persona = revisarCon('revisionDelPlan', { plan_review: { routine_approval: 'person' } });
  assert.strictEqual(persona.ok, true, JSON.stringify(persona.problems));
  const bien = revisarCon('revisionDelPlan', { plan_review: { routine: 'always', owner_away_minutes: 30, lenses: ['suposicion-falsa', 'prueba-que-falta'] } });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.deepStrictEqual(JSON.parse(bien.texto).plan_review, { routine: 'always', owner_away_minutes: 30, lenses: ['suposicion-falsa', 'prueba-que-falta'] });
  const malo = revisarCon('revisionDelPlan', { plan_review: { owner_away_minutes: 500 } });
  assert.strictEqual(malo.ok, false);
  assert.ok(malo.problems.some((p) => p.path === 'plan_review.owner_away_minutes'));
  for (const [k, t] of RA_TEXTOS('pantalla.revisionDelPlan')) assert.ok(t.es && t.en, `${k} en los dos idiomas`);
  // los valores de fábrica, dichos en los textos
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.match(TEXTOS['pantalla.revisionDelPlanMinutos'].es, /20/);
});

test('SiteConfig_LasOpcionesDelPaseAdversarial (T38) @story-8.221 @ac-28 @ac-45 @ac-46 — cinco controles nuevos y la gravedad en las vueltas', async () => {
  const r = await pantallaConPestanas({ secciones: [...TODAS.map((id) => SEC(id)), SEC('paseAdversarial', { repo: 'perfil', borrador: {} }), SEC('revision', { repo: 'perfil', borrador: {} })] });
  const cinco = ['deep_review.delicate', 'deep_review.small_max_files', 'deep_review.small_routine_day', 'deep_review.small_routine_owner_away', 'deep_review.large_routine'];
  for (const p of cinco) assert.ok(controlesDe(r, 'paseAdversarial').includes(p), `el control ${p}`);
  assert.deepStrictEqual(opcionesRA(r, 'paseAdversarial', 'deep_review.small_routine_owner_away'), ['', 'run', 'skip', 'wait']);
  assert.deepStrictEqual(opcionesRA(r, 'revision', 'review.blocking_severity'), ['', 'bug', 'robustness', 'all']);
  const bien = revisarCon('paseAdversarial', { deep_review: { default: 'auto', small_max_files: 8, small_routine_day: 'run' } });
  assert.strictEqual(bien.ok, true, JSON.stringify(bien.problems));
  assert.deepStrictEqual(JSON.parse(bien.texto).deep_review, { default: 'auto', small_max_files: 8, small_routine_day: 'run' });
  assert.strictEqual(revisarCon('paseAdversarial', { deep_review: { small_max_files: 0 } }).ok, false);
  const sev = revisarCon('revision', { review: { blocking_severity: 'robustness' } });
  assert.strictEqual(sev.ok, true, JSON.stringify(sev.problems));
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.match(TEXTOS['pantalla.topeDeVueltasCampo'].es, /vacío: 3/);
  assert.match(TEXTOS['pantalla.vueltasDeRevisoresAyuda'].es, /De fábrica, 3/);
  // T58: el tope vale para las dos revisiones, en los dos idiomas
  assert.match(TEXTOS['pantalla.topeDeVueltasCampo'].en, /empty: 3/);
  assert.match(TEXTOS['pantalla.vueltasDeRevisoresAyuda'].en, /Built-in: 3/);
  assert.match(TEXTOS['pantalla.vueltasDeRevisoresAyuda'].es, /revisan y corrigen.*rechazar su plan/);
  assert.match(TEXTOS['pantalla.vueltasDeRevisoresAyuda'].en, /review and fix.*plan can be rejected/);
});

// ── Las máquinas que no son del equipo: «No es del equipo», «Ocultar» y «Mostrar» ─────────────────────────────────────

/** La pantalla de Configuración en un DOM falso, con botones que se pueden tocar; `revisar` contesta /api/config/revisar. */
async function pantallaPersonas(seccion, revisar = () => new Promise(() => {})) {
  const nodo = (tag) => { const n = { tag, hijos: [], textContent: '', attrs: {}, on: {}, setAttribute(k, v) { n.attrs[k] = String(v); }, getAttribute(k) { return k in n.attrs ? n.attrs[k] : null; }, removeAttribute(k) { delete n.attrs[k]; }, appendChild(c) { n.hijos.push(c); return c; }, addEventListener(e, f) { n.on[e] = f; }, replaceChildren(...cs) { n.hijos = cs; } }; return n; };
  const app = nodo('div');
  const document = { querySelector: () => null, getElementById: (id) => (id === 'config-app' ? app : null), createElement: (tg) => nodo(tg) };
  const respuesta = { ok: true, secciones: [seccion], proponer: { operaciones: { habilitado: true }, perfil: { habilitado: true } }, versiones: [], productos: [] };
  const pedidos = [];
  const fetch = (ruta, o) => {
    const cuerpo = o && o.body ? JSON.parse(o.body) : null;
    pedidos.push({ ruta, cuerpo });
    if (ruta === '/api/config') return Promise.resolve({ status: 200, json: () => Promise.resolve(respuesta) });
    if (ruta === '/api/config/revisar') return Promise.resolve({ status: 200, json: () => Promise.resolve(revisar(cuerpo)) });
    return new Promise(() => {});
  };
  new Function('document', 'fetch', ORG.pantalla('es'))(document, fetch);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const todo = (n) => { const out = []; const walk = (x) => { out.push(x); (x.hijos || []).forEach(walk); }; walk(n); return out; };
  const renglon = (maquina) => todo(app).filter((n) => n.tag === 'li' && todo(n).some((x) => x.textContent === maquina)).pop();
  const botones = (n) => todo(n || app).filter((x) => x.tag === 'button').map((b) => b.textContent);
  const tocar = async (maquina, texto) => { const b = todo(renglon(maquina)).filter((x) => x.tag === 'button' && x.textContent === texto).pop(); assert.ok(b, `«${texto}» en ${maquina}`); b.on.click({}); for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  return { renglon, botones, tocar, pedidos };
}
const SEC_PERSONAS = (extras, people) => ({ id: 'personas', titulo: 'personas', repo: 'operaciones', estado: 'cargado', soloLectura: false, borrador: { people }, problems: [], avisos: [], extras });
const esTexto = (k) => require(path.join(ROOT, 'scripts', 'site', 'texts.js')).t('es', k);

test('T21 SiteAccess_PorConfirmar_TieneNoEsDelEquipo @story-8.234 @ac-21 — la máquina por confirmar trae «Confirmar» y «No es del equipo»; la confirmada, «Ocultar»; la oculta, «Mostrar»', async () => {
  const people = { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } }, hidden_machines: { 'maq-lab': { reason: 'hidden', hidden_by: LEAD, hidden_on: '2026-11-01' } } };
  const extras = {
    porConfirmar: [{ maquina: 'maq-c', estado: 'sin_confirmar', correo: 'dev.c@ejemplo.test', dia: '2026-10-15', corridas: 2, otras: [] }],
    ocultas: [{ maquina: 'maq-lab', razon: 'hidden', por: LEAD, el: '2026-11-01', confirmada: true }],
  };
  const p = await pantallaPersonas(SEC_PERSONAS(extras, people), () => ({ ok: true, texto: '{}\n', diferencia: [], resumen: [], problems: [], avisos: [], borrador: { people } }));
  assert.deepStrictEqual(p.botones(p.renglon('maq-c')), [esTexto('pantalla.confirmar'), esTexto('pantalla.noEsDelEquipo')]);
  assert.ok(p.botones(p.renglon('maq-a')).includes(esTexto('pantalla.ocultar')), 'la confirmada se puede ocultar');
  assert.ok(p.botones(p.renglon('maq-lab')).includes(esTexto('pantalla.mostrar')), 'la oculta se puede mostrar');
  // cada botón pide su borrador por el mismo camino que «Confirmar»
  await p.tocar('maq-c', esTexto('pantalla.noEsDelEquipo'));
  const q = await pantallaPersonas(SEC_PERSONAS(extras, people), () => ({ ok: true, texto: '{}\n', diferencia: [], resumen: [], problems: [], avisos: [], borrador: { people } }));
  await q.tocar('maq-a', esTexto('pantalla.ocultar'));
  const r = await pantallaPersonas(SEC_PERSONAS(extras, people), () => ({ ok: true, texto: '{}\n', diferencia: [], resumen: [], problems: [], avisos: [], borrador: { people } }));
  await r.tocar('maq-lab', esTexto('pantalla.mostrar'));
  const accion = (x) => x.pedidos.filter((y) => y.ruta === '/api/config/revisar').map((y) => [y.cuerpo.borrador.accion, y.cuerpo.borrador.maquina]);
  assert.deepStrictEqual([...accion(p), ...accion(q), ...accion(r)], [['not_team', 'maq-c'], ['hide', 'maq-a'], ['show', 'maq-lab']]);
});

test('T22 SiteAccess_NoEsDelEquipo_SeOcultaSinBorrar @story-8.234 @ac-22 — el borrador anota quién y cuándo en hidden_machines, el lector lo valida y la carpeta sigue', async () => {
  const ops = clon({ 'operations.json': opsBase() });
  const espejo = tmp('site-config-ocultas-');
  fs.mkdirSync(path.join(espejo, 'maq-c', 'registros'), { recursive: true });
  const inf = H.informados({ 'maq-c': 'dev.c@ejemplo.test' });
  await conPestana({ fuentes: fuentesCon({ ops, informados: inf, espejo }), opciones: { hoy: () => HOY } }, async ({ h, entrar, token, escribir }) => {
    const lead = await entrar(LEAD);
    const tok = await token(lead);
    const r = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { accion: 'not_team', maquina: 'maq-c', people: {} } })).json;
    assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
    const doc = JSON.parse(r.texto);
    assert.deepStrictEqual(doc.people.hidden_machines, { 'maq-c': { reason: 'not_team', hidden_by: LEAD, hidden_on: HOY } });
    assert.ok(!doc.people.machines || !doc.people.machines['maq-c'], 'no la confirma');
    assert.ok(fs.existsSync(path.join(espejo, 'maq-c')), 'la carpeta del buzón sigue');
    // con el pedido aplicado, no sale por confirmar y sí en «Ocultas»
    const aplicado = opsBase({ people: doc.people });
    const fuentes2 = fuentesCon({ ops: clon({ 'operations.json': aplicado }), config: aplicado, informados: inf, espejo });
    await conPestana({ fuentes: fuentes2 }, async ({ h: h2, entrar: e2 }) => {
      const vista = (await h2.pedir('/api/config', { cookie: await e2(LEAD) })).json.secciones.find((s) => s.id === 'personas');
      assert.deepStrictEqual(vista.extras.porConfirmar, []);
      assert.deepStrictEqual(vista.extras.ocultas.map((x) => [x.maquina, x.razon, x.por, x.el]), [['maq-c', 'not_team', LEAD, HOY]]);
    });
    // el lector: una razón fuera de la lista, un correo o un día mal escritos, una clave desconocida, no pasan
    const malas = [
      [{ reason: 'otra', hidden_by: LEAD, hidden_on: HOY }, 'people.hidden_machines.maq-c.reason'],
      [{ reason: 'hidden', hidden_by: 'no-es-correo', hidden_on: HOY }, 'people.hidden_machines.maq-c.hidden_by'],
      [{ reason: 'hidden', hidden_by: LEAD, hidden_on: '2026-13-40' }, 'people.hidden_machines.maq-c.hidden_on'],
      [{ reason: 'hidden', hidden_by: LEAD, hidden_on: HOY, extra: 1 }, 'people.hidden_machines.maq-c'],
      [{ reason: 'hidden', hidden_by: LEAD }, 'people.hidden_machines.maq-c.hidden_on'],
    ];
    for (const [entrada, ruta] of malas) {
      const m = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { people: { hidden_machines: { 'maq-c': entrada } } } })).json;
      assert.strictEqual(m.ok, false, JSON.stringify(entrada));
      assert.ok(m.problems.some((x) => x.path === ruta || x.path.startsWith(`${ruta}.`)), `${ruta}: ${JSON.stringify(m.problems)}`);
    }
    const nombreMalo = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { people: { hidden_machines: { 'Maq C': { reason: 'hidden', hidden_by: LEAD, hidden_on: HOY } } } } })).json;
    assert.strictEqual(nombreMalo.ok, false);
  });
});

test('T23 SiteAccess_Confirmada_SeOcultaYSeMuestra @story-8.234 @ac-23 — Configuración: ocultar deja la confirmación, mostrar la devuelve; caida y «Versiones» no la cuentan', async () => {
  const machines = { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' }, 'maq-lab': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } };
  const config = opsBase({ site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV] }] }, people: { machines } });
  const inf = H.informados({ 'maq-a': null, 'maq-lab': null });
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': config }), config, informados: inf }), opciones: { hoy: () => HOY } }, async ({ entrar, token, escribir }) => {
    const lead = await entrar(LEAD);
    const tok = await token(lead);
    const o = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { accion: 'hide', maquina: 'maq-lab', people: { machines } } })).json;
    assert.strictEqual(o.ok, true, JSON.stringify(o.problems));
    const doc = JSON.parse(o.texto);
    assert.deepStrictEqual(doc.people.machines, machines, 'la confirmación queda intacta');
    assert.deepStrictEqual(doc.people.hidden_machines, { 'maq-lab': { reason: 'hidden', hidden_by: LEAD, hidden_on: HOY } });
    const m = (await escribir('/api/config/revisar', lead, tok, { seccion: 'personas', borrador: { accion: 'show', maquina: 'maq-lab', people: doc.people } })).json;
    assert.strictEqual(m.ok, true, JSON.stringify(m.problems));
    const doc2 = JSON.parse(m.texto);
    assert.deepStrictEqual(doc2.people.machines, machines);
    assert.ok(!doc2.people.hidden_machines, 'sin ocultas, la clave sale');
  });
  // la persona con todas sus máquinas ocultas o en orden no figura «caída»: una oculta no cuenta
  const conOculta = opsBase({ site: config.site, people: { machines, hidden_machines: { 'maq-lab': { reason: 'hidden', hidden_by: LEAD, hidden_on: HOY } } } });
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': conOculta }), config: conOculta, informados: inf }) }, async ({ h, entrar }) => {
    const p = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'personas');
    assert.strictEqual(p.extras.personas.find((x) => x.correo === DEV).caida, false);
  });
  const soloOculta = opsBase({ site: config.site, people: { machines: { 'maq-lab': machines['maq-lab'] }, hidden_machines: { 'maq-lab': { reason: 'hidden', hidden_by: LEAD, hidden_on: HOY } } } });
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': soloOculta }), config: soloOculta, informados: inf }) }, async ({ h, entrar }) => {
    const p = (await h.pedir('/api/config', { cookie: await entrar(LEAD) })).json.secciones.find((s) => s.id === 'personas');
    assert.strictEqual(p.extras.personas.find((x) => x.correo === DEV).caida, false, 'esconder su única máquina no la vuelve caída');
  });
  // «Versiones»: la oculta no arma fila, así que tampoco frena subir la versión mínima del arnés
  const espejo = tmp('site-config-versiones-');
  for (const [m, v] of [['maq-a', '2026.10.15.48'], ['maq-lab', '2026.09.01.1']]) {
    fs.mkdirSync(path.join(espejo, m, 'registros'), { recursive: true });
    fs.writeFileSync(path.join(espejo, m, 'registros', 'place.json'), JSON.stringify({ day: '2026-10-15', install: { version: v } }));
  }
  const AHORA_V = Date.parse('2026-10-16T12:00:00Z');
  const todas = ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.15.48', ahora: AHORA_V });
  assert.deepStrictEqual(todas.map((x) => x.maquina), ['maq-a', 'maq-lab']);
  const sinOculta = ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.15.48', ahora: AHORA_V, ocultas: new Set(['maq-lab']) });
  assert.deepStrictEqual(sinOculta.map((x) => x.maquina), ['maq-a']);
});

test('T24 SiteAccess_NoAdministrador_SinBotones @story-8.234 @ac-24 — una persona no recibe Configuración, ni sus botones ni hidden_machines', async () => {
  const conOculta = opsBase({ site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [DEV] }] }, people: { machines: {}, hidden_machines: { 'maq-lab': { reason: 'not_team', hidden_by: LEAD, hidden_on: HOY } } } });
  await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': conOculta }), config: conOculta, informados: H.informados({ 'maq-lab': null }) }) }, async ({ h, entrar, token, escribir }) => {
    const dev = await entrar(DEV);
    const r = await h.pedir('/api/config', { cookie: dev });
    assert.strictEqual(r.status, 403);
    assert.ok(!String(r.texto || '').includes('hidden_machines') && !String(r.texto || '').includes('maq-lab'));
    const tok = await token(dev).catch(() => null);
    const w = await escribir('/api/config/revisar', dev, tok, { seccion: 'personas', borrador: { accion: 'not_team', maquina: 'maq-x', people: {} } });
    assert.strictEqual(w.status, 403);
  });
});

// 🔴 Falla con: el sitio o su guía mandando a la terminal el cambio de un control, que ya se aprueba con un click; o
// prometiendo el click para la emergencia, que sigue sólo en la terminal; o sin decir que no se delega.
test('8.176-Textos_ConUnClickOEnSuTerminal @story-8.176 @ac-7', () => {
  const textos = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const guias = { es: fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.md'), 'utf8'),
    en: fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.en.md'), 'utf8') };
  const espera = {
    es: { click: /con un click \(en Codex, en su terminal\)/, sola: /emergencia[^.]*sólo en su terminal/, noDelega: /no se delega/ },
    en: { click: /with a click \(in Codex, at their terminal\)/, sola: /emergency[^.]*only at their terminal/, noDelega: /not delegated/ },
  };
  for (const lengua of ['es', 'en']) {
    for (const clave of ['pantalla.firmaDelegadaAviso', 'pantalla.firmasNivel3Frase']) {
      const t = textos.t(lengua, clave);
      for (const [que, re] of Object.entries(espera[lengua])) assert.match(t, re, `${clave} (${lengua}): ${que}`);
    }
    const aviso = textos.t(lengua, 'pantalla.firmaDelegadaAviso');
    assert.ok(guias[lengua].replace(/\s+/g, ' ').includes(aviso), `la guía (${lengua}) copia el aviso tal cual: ${aviso}`);
  }
  assert.ok(!/en su terminal; esto no lo cambia/.test(guias.es + textos.t('es', 'pantalla.firmaDelegadaAviso')), 'el aviso viejo ya no está');
  assert.ok(!/at their terminal; this does not change that/.test(guias.en + textos.t('en', 'pantalla.firmaDelegadaAviso')), 'ni en inglés');
});

// 🔴 mutación: la ficha «Secciones sin cambios N de M» sin decir qué son las que faltan: las sólo para mirar parecen
// secciones con cambios pendientes (A180).
test('A180 FichaSeccionesAlDia_DiceQueSonLasQueFaltan — las sólo para mirar se nombran, no parecen cambios pendientes', async () => {
  const secs = TODAS.map((id) => SEC(id, id === 'ado' || id === 'umbrales' ? { soloLectura: true, motivo: 'x' } : {}));
  const r = await pantallaConPestanas({ secciones: secs });
  const textoDe = (n) => [n.textContent || '', ...(n.hijos || []).map(textoDe)].join(' ');
  const kpis = [];
  const walk = (x) => { if (/\bkpi\b/.test(x.attrs.class || '')) kpis.push(x); (x.hijos || []).forEach(walk); };
  walk(r.resumen);
  const ficha = kpis.find((k) => /Secciones al día/.test(textoDe(k)));
  assert.ok(ficha, `la ficha se llama como en la Ayuda: ${kpis.map(textoDe).join(' | ')}`);
  const t = textoDe(ficha);
  assert.match(t, /15 de 17/);
  assert.match(t, /sólo para mirar/, 'dice qué son las dos que faltan');
});

// 🔴 mutación: las tablas de modelos de OpenAI, Ollama y Cursor sin título propio (el proveedor sólo aparecía debajo), o
// la ayuda con «inherit» como palabra del texto (A183).
test('A183 ModelosPorProveedor_CadaTablaConSuTitulo — el nombre del proveedor va arriba de su tabla', async () => {
  const r = await pantallaConPestanas({ secciones: TODAS.map((id) => SEC(id)), hash: '#tab-claude' });
  const todos = [];
  const walk = (x, padre) => { todos.push({ x, padre }); (x.hijos || []).forEach((h) => walk(h, x)); };
  walk(r.app, null);
  const tablas = todos.filter(({ x }) => x.attrs['data-proveedor']);
  assert.ok(tablas.length >= 4, `las tablas por proveedor: ${tablas.length}`);
  for (const { x, padre } of tablas) {
    const i = padre.hijos.indexOf(x);
    const antes = padre.hijos[i - 1] || {};
    assert.ok(/\bprov-t\b/.test(antes.attrs && antes.attrs.class || '') && antes.textContent === x.attrs['aria-label'], `la tabla de ${x.attrs['data-proveedor']} lleva su título arriba`);
  }
  const TX = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.doesNotMatch(TX.t('es', 'pantalla.porProveedorAyuda'), /«inherit»/, 'en castellano, «el del dev»; inherit sólo como lo que dice el archivo');
});

// 🔴 mutación: los selectores de «Cómo trabaja el agente» con ancho fijo de 13em, que cortan la opción elegida
// («sin configurar (la noche», «el equivalente de cada r») (A182).
test('A182 SelectoresDeModelos_NoCortanLaOpcion — crecen desde 13em hasta el ancho de su celda', () => {
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  const regla = (css.match(/\.tabla2\.modelos select\.corto\{[^}]*\}/) || [''])[0];
  assert.ok(regla, 'la regla está');
  assert.doesNotMatch(regla, /(^|[{;])width:13em/, 'sin ancho fijo');
  assert.match(regla, /min-width:13em/);
  assert.match(regla, /width:auto/);
});

// 🔴 mutación: en el celular la barra de las partes de Configuración se desliza de costado sin decirlo y dos pestañas
// quedan fuera de la vista (A179): en pantalla angosta las pestañas bajan de renglón y se ven todas.
test('A179 Celular_PestanasDeConfiguracionSeVenTodas — en pantalla angosta bajan de renglón', () => {
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  const angosta = (css.match(/@media \(max-width:640px\)\{[^@]*/g) || []).join('');
  assert.match(angosta, /\.pestanas\{[^}]*flex-wrap:wrap/, 'las pestañas bajan de renglón');
  assert.match(angosta, /\.pestanas\{[^}]*overflow-x:visible/, 'y no se esconden de costado');
});

// 🔴 mutación: el título y la etiqueta de «Quién ve las oficinas» con la misma frase (A187), o el estado de una máquina
// atrasada hablando de «la imagen» sin decir cuál (A191).
test('A187 A191 Personas_OficinasSinFraseRepetida_YVersionDiceContraQue', async () => {
  const r = await pantallaConPestanas({ secciones: TODAS.map((id) => SEC(id)) });
  const todos = [];
  const walk = (x) => { todos.push(x); (x.hijos || []).forEach(walk); };
  walk(r.app);
  const titulo = todos.find((n) => /\bsub-t\b/.test(n.attrs.class || '') && /Quién ve las oficinas/.test(n.textContent));
  assert.ok(titulo, 'el título está');
  const etiquetas = todos.filter((n) => n.tag === 'label' && /oficinas|las ven|Pueden verlas/i.test(n.textContent));
  assert.ok(etiquetas.length, 'el selector tiene su etiqueta');
  for (const e of etiquetas) assert.notStrictEqual(e.textContent, titulo.textContent, 'la etiqueta no repite el título');
  const TX = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  assert.doesNotMatch(TX.t('es', 'org.atrasada', { version: '1.2' }), /la imagen/, 'dice contra qué compara');
  assert.match(TX.t('es', 'org.atrasada', { version: '1.2' }), /versión que conoce el sitio \(1\.2\)/);
});

// 🔴 mutación: un revisor sin nombre en castellano de un paquete de la organización rotulado «revisor del arnés» (A185).
test('A185 Revisores_DelPaqueteNoSonDelArnes — el revisor de un paquete sin nombre en castellano dice que es del paquete', async () => {
  const sec = { ...secModelos({}), extras: { hoy: MOD_DEFAULTS, revisores: [], porPaquete: [
    { paquete: null, revisores: [{ id: 'arnes-sin-nombre-x', fabrica: null }] },
    { paquete: 'acme-api', revisores: [{ id: 'acme-api-reviewer', fabrica: null }] },
  ] } };
  const t = (await compacta(sec)).textoDe('modelos');
  assert.match(t, /acme-api-reviewer[^|]*\| revisor del paquete \(sin nombre en castellano\)/);
  assert.doesNotMatch(t, /acme-api-reviewer[^|]*\| revisor del arnés/);
  assert.match(t, /arnes-sin-nombre-x[^|]*\| revisor del arnés \(sin nombre en castellano\)/, 'el del arnés sigue diciéndolo');
});

// 🔴 mutación: el campo de la cobertura vacío sin su «75 (de fábrica)», o el del pase con otra forma que los demás
// («De fábrica: 6»), así el valor de fábrica no se ve igual en todos (A188).
test('A188 Campos_DicenSuValorDeFabrica — cobertura «75 (de fábrica)», cambio chico «6 (de fábrica)»', async () => {
  const r = await pantallaConPestanas({ secciones: [...TODAS, 'cobertura', 'paseAdversarial'].map((id) => SEC(id)), hash: '#tab-claude' });
  const todos = [];
  const walk = (x) => { todos.push(x); (x.hijos || []).forEach(walk); };
  walk(r.app);
  const campo = (ruta) => todos.find((n) => n.tag === 'input' && n.attrs['data-path'] === ruta);
  assert.ok(campo('coverage.min_touched_lines_pct'), 'el campo de la cobertura está');
  assert.strictEqual(campo('coverage.min_touched_lines_pct').attrs.placeholder, '75 (de fábrica)');
  assert.ok(campo('deep_review.small_max_files'), 'el del cambio chico está');
  assert.strictEqual(campo('deep_review.small_max_files').attrs.placeholder, '6 (de fábrica)');
});

// 🔴 mutación: la Ayuda que pone «Lo que trae la organización» debajo de Repos y productos, cuando está en la pestaña
// El sitio y la instalación (A189).
test('A189 Ayuda_LoQueTraeLaOrganizacion_EnSuPestana — la guía la manda a El sitio y la instalación', () => {
  for (const [archivo, bloque, pestana] of [['organization-site.md', 'Lo que trae la organización', 'El sitio y la instalación'], ['organization-site.en.md', 'What the organization provides', 'The site and installation']]) {
    const texto = fs.readFileSync(path.join(ROOT, 'guides', archivo), 'utf8');
    const parrafo = (texto.split(/\n\s*\n/).find((p) => p.includes(`**${bloque}**`)) || '').replace(/\s+/g, ' ');
    assert.ok(parrafo, `${archivo}: el párrafo está`);
    assert.ok(parrafo.includes(pestana), `${archivo}: dice que está en ${pestana}`);
  }
});

// 🔴 mutación: «Qué versión del arnés tiene cada máquina» diciendo siempre «se actualizan solas al arrancar», también con
// la opción de fábrica, que pregunta a cada dev (A190).
test('A190 Versiones_DiceComoSeActualizanSegunLaOpcion — «solas» sólo con update.apply auto', async () => {
  const texto = async (apply) => {
    const secs = TODAS.map((id) => SEC(id, id === 'actualizacion' ? { borrador: apply ? { update: { apply } } : {} } : {}));
    const r = await pantallaConPestanas({ secciones: secs, hash: '#tab-instalacion' });
    const todos = [];
    const walk = (x) => { todos.push(x); (x.hijos || []).forEach(walk); };
    walk(r.app);
    return (todos.find((n) => /La que informó cada una/.test(n.textContent || '')) || {}).textContent || '';
  };
  assert.match(await texto('auto'), /Se actualizan solas al arrancar/);
  for (const apply of [null, 'ask']) {
    const t = await texto(apply);
    assert.ok(t, `${apply}: el texto está`);
    assert.doesNotMatch(t, /solas/, `${apply}: no dice que se actualizan solas`);
    assert.match(t, /le pregunta a su dev/);
  }
});

// 🔴 mutación: «2 productos con algo para mirar» cuando es una sola diferencia vista desde los dos lados, o el rótulo
// «Producto X · productos» sin decir que «productos» es el grupo (A186).
test('A186 Paridad_CuentaDiferencias_YNombraElGrupo — una diferencia vista de los dos lados es una', async () => {
  const vista = { texto: 'medida', fecha: '2026-11-27', unidad: 'productos', definicion: { rasgos: [{ id: 'escaneo', que: 'escaneo' }] }, declaradas: [], productos: [
    { producto: 'Producto X', grupos: ['productos'], faltan: [{ rasgo: 'escaneo' }], tiene: [], vencidas: [] },
    { producto: 'Producto Y', grupos: ['productos'], faltan: [], tiene: [{ rasgo: 'escaneo' }], vencidas: [] },
  ] };
  const secs = TODAS.map((id) => SEC(id, id === 'paridad' ? { vista } : {}));
  const r = await pantallaConPestanas({ secciones: secs, hash: '#tab-repos' });
  const todos = [];
  const walk = (x) => { todos.push(x); (x.hijos || []).forEach(walk); };
  walk(r.app);
  const textos = todos.map((n) => n.textContent || '').filter(Boolean);
  assert.ok(textos.some((t) => /^1 diferencia, que se ve en 2 productos/.test(t)), `el resumen cuenta la diferencia: ${textos.filter((t) => /algo para mirar|diferencia/.test(t)).join(' | ')}`);
  assert.ok(!textos.some((t) => /2 productos con algo para mirar/.test(t)));
  assert.ok(textos.includes('Producto X (grupo: productos)'), 'el rótulo dice que es el grupo');
});

// 🔴 mutación: en «Quién firma cada cosa», dos formas de la misma firma con el mismo rótulo («se pide con su comando» dos
// veces), sin decir cuál es cuál (A184).
test('A184 Firmas_FormasRepetidas_DicenCualEsCual — cada forma con su comando cuando hay dos del mismo tipo', async () => {
  const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: {} })]);
  assert.strictEqual(p.error, null);
  const fila = p.todo(p.sec('aprobaciones')).find((n) => n.attrs['data-firma-grupo'] === 'lost-run');
  assert.ok(fila, 'la fila de dar por perdida una ejecución');
  const rotulos = p.todo(fila).filter((n) => /\bforma\b/.test(n.attrs.class || '')).map((n) => (n.hijos[0] && n.hijos[0].textContent) || '');
  assert.ok(rotulos.length >= 3, `sus formas: ${rotulos.join(' | ')}`);
  assert.strictEqual(new Set(rotulos).size, rotulos.length, `cada forma se distingue: ${rotulos.join(' | ')}`);
  assert.ok(rotulos.some((r) => /como deuda/.test(r)), 'con lo que aprueba esa forma, sin su id');
});

// 🔴 mutación: en el celular, Umbrales sin los títulos VERDE y ROJO (la cabecera escondida): quedan dos números sueltos
// (A179). La cabecera se ve con la misma forma que los renglones, así cada título queda arriba de su valor.
test('A179b Celular_UmbralesConSusTitulos — la cabecera no se esconde en pantalla angosta', () => {
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  const angosta = (css.match(/@media \(max-width:640px\)\{[^@]*/g) || []).join('');
  assert.doesNotMatch(angosta, /\.thr\.h\{display:none\}/, 'la cabecera de Umbrales no se esconde');
  // y los selectores de los modelos no quedan en un ancho fijo que corta la opción («el suyo, sin ca»)
  assert.doesNotMatch(angosta, /\.tabla2\.modelos select\.corto\{width:12em\}/);
  assert.match(angosta, /\.tabla2\.modelos select\.corto\{[^}]*max-width:100%/);
});

// 🔴 mutación: en el celular, el desplegable del modelo de cada revisor en una columna angosta que corta lo elegido («el
// suyo, sin ca») (A206): baja a su propio renglón, con todo el ancho.
test('A206 Celular_RevisoresConElDesplegableEntero — el desplegable de cada revisor ocupa el renglón', () => {
  const css = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'static', 'site.css'), 'utf8');
  const angosta = (css.match(/@media \(max-width:640px\)\{[^@]*/g) || []).join('');
  assert.match(angosta, /\.tabla2\.revisores \.r > \.acc\{[^}]*grid-column:1\/-1/);
});

// 🔴 mutación: una firma que ya no apaga nada de vuelta en la tabla, o el renglón de las retiradas dibujado sin
// ninguna (A184). Las que ya no apagaban nada salieron del catálogo a su lista de retiradas: un perfil que todavía las
// nombra se lee sin ellas, y la pantalla las muestra con su «Quitar» como a cualquier valor que el lector no acepta.
test('A184b Firmas_SinRetiradasEnLaTabla — ninguna firma de la tabla está retirada, y no hay renglón de retiradas', async () => {
  const SIGS = require(path.join(ROOT, 'scripts', 'lib', 'signatures.js'));
  assert.deepStrictEqual(SIGS.SIGNATURES.filter((f) => /\(retirada/.test(f.approves)).map((f) => f.id), [], 'ninguna firma de la tabla está retirada');
  for (const id of ['escape:TYCON_SAFETY_OFF', 'escape:TYCON_PROD_LINT', 'escape:TYCON_NO_DEEP_REVIEW']) assert.ok(SIGS.isRetired(id), `${id}: en las retiradas`);
  const p = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: {} })]);
  assert.strictEqual(p.error, null);
  assert.ok(!p.todo(p.sec('aprobaciones')).some((n) => n.attrs['data-firma-retiradas']), 'sin renglón de retiradas');
  // guardada en «sólo del dueño»: su fila, con el botón para quitarla, y quitarla deja la lista vacía
  const g = await pantallaFalsa([seccionPerfil('aprobaciones', { approvals: { relay_session: 'coordinadora', owner_only: ['escape:TYCON_SAFETY_OFF'] } })]);
  const fila = g.todo(g.sec('aprobaciones')).find((n) => n.attrs['data-firma-desconocida'] === 'escape:TYCON_SAFETY_OFF');
  assert.ok(fila, 'la retirada guardada tiene su fila');
  const quitar = g.todo(fila).find((n) => n.tag === 'button' && n.textContent === 'Quitar');
  assert.ok(quitar, 'con el botón para quitarla');
  quitar.on.click();
  assert.ok(!((await borradorAlRevisar(g)).approvals || {}).owner_only, 'quitada, la lista queda vacía');
});

// ── A452: la llave de SUBIDA del buzón de las máquinas, cargada desde el sitio ──
// 🔴 Falla con: un sitio que propone una llave sin probarla, que acepta una que lee, lista o borra, o que devuelve el
// secreto en una respuesta, en la vista previa, en el cuerpo del pedido o en el registro.
const SECRETO_HMAC = `Sx${crypto.randomBytes(24).toString('base64').replace(/[^A-Za-z0-9]/g, 'q')}`;
const LLAVE_GCS = { provider: 'gcs', bucket: 'buzon-acme', accessId: 'GOOG1EACMEACCESSID0001', secret: SECRETO_HMAC, vence: '2027-01-31' };
const FIRMA_SAS = `firma${crypto.randomBytes(12).toString('hex')}`;
const LLAVE_AZURE = { provider: 'azure-blob', cuenta: 'acmebuzon', contenedor: 'corridas', sas: `sv=2021-08-06&sr=c&si=solo-crear&sig=${FIRMA_SAS}`, vence: '2027-01-31' };

/** La nube de mentira: contesta a cada pedido según `como(metodo, ruta)` → [status, código]. Anota lo que le piden. */
async function nubeFalsa(como) {
  const http = require('http');
  const pedidos = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    pedidos.push({ metodo: req.method, ruta: u.pathname });
    const [status, codigo] = como(req.method, u.pathname);
    res.writeHead(status, codigo ? { 'content-type': 'application/xml', 'x-ms-error-code': codigo } : {});
    res.end(codigo ? `<?xml version="1.0"?><Error><Code>${codigo}</Code></Error>` : '');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, pedidos, cerrar: () => new Promise((r) => srv.close(r)) };
}
const SOLO_CREA_GCS = () => [403, 'AccessDenied'];
const SOLO_CREA_AZURE = () => [403, 'AuthorizationPermissionMismatch'];

/** El sitio con el perfil por HTTP (y la llave que ya tenga), el Azure de mentira del perfil y la nube del buzón. */
async function conBuzon({ nube, llaveDeHoy = null, espejo = null }, fn) {
  const { arrancarAdoFalso } = require('./lib/fake-ado-api.js');
  let ado; let r; let dir;
  const registro = [];
  try {
    ado = await arrancarAdoFalso({ org: 'acme', project: 'Proy', repo: 'perfil' });
    // main pide un revisor que no sea quien propone: el pedido queda abierto para una persona
    ado.st.politicas = [{ isEnabled: true, isBlocking: true, type: { displayName: 'Minimum number of reviewers' }, settings: { minimumApproverCount: 1, creatorVoteCounts: false, scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: ado.st.repoId }] } }];
    ({ r, dir } = await opsPorHttp({ 'team-repos.json': TR_BASE, ...(llaveDeHoy ? { 'scripts/metrics/corridas-buzon.json': llaveDeHoy } : {}) }));
    const remotos = { perfil: { platform: 'azure', org: 'acme', project: 'Proy', repo: 'perfil', web: 'https://dev.azure.com/acme/Proy/_git/perfil' } };
    const config = opsBase();
    await conPestana({ fuentes: fuentesCon({ ops: clon({ 'operations.json': config }), perfil: dir, config, espejo }), env: { ...PERFIL_ENV, SITE_PROFILE_WRITE_TOKEN: ESCRITURA },
      opciones: { remotos, urlBase: { azure: ado.base, buzon: nube ? nube.url : 'http://127.0.0.1:9' }, log: (l) => registro.push(String(l)) } }, async (ctx) => {
      const lead = await ctx.entrar(LEAD); const tok = await ctx.token(lead);
      const textos = [];
      const vista = async () => { const x = await ctx.h.pedir('/api/config/buzon', { cookie: lead }); textos.push(x.texto); return x.json; };
      const revisar = async (llave) => { const x = await ctx.escribir('/api/config/buzon/revisar', lead, tok, llave); textos.push(x.texto); return x.json; };
      const proponer = async (llave) => { const v = await vista(); const x = await ctx.escribir('/api/config/buzon/proponer', lead, tok, { ...llave, oid: v.oid }); textos.push(x.texto); return x.json; };
      await fn({ ...ctx, ado, r, vista, revisar, proponer, textos, registro });
    });
  } finally { await cerrarTodos(ado, r, nube); }
}
const sinSecreto = (textos, ...secretos) => { for (const t of textos) for (const s of secretos) assert.ok(!String(t).includes(s), `apareció el secreto en: ${String(t).slice(0, 200)}`); };

test('A452 Buzon_LlaveConPermisosDeMas_SeRechazaYNoAbreNada — la llave que puede más que crear no se propone', { skip: SIN_BACKEND, timeout: 120000 }, async () => {
  const casos = [
    ['GCS que lista', LLAVE_GCS, (m, ruta) => (m === 'GET' && ruta === '/buzon-acme' ? [200, null] : [403, 'AccessDenied']), /puede listar/],
    ['GCS que borra', LLAVE_GCS, (m) => (m === 'DELETE' ? [404, 'NoSuchKey'] : [403, 'AccessDenied']), /puede borrar/],
    ['Azure que lee', LLAVE_AZURE, (m, ruta) => (m === 'GET' && ruta !== '/corridas' ? [404, 'BlobNotFound'] : [403, 'AuthorizationPermissionMismatch']), /puede leer/],
  ];
  for (const [nombre, llave, como, motivo] of casos) {
    const nube = await nubeFalsa(como);
    await conBuzon({ nube }, async ({ ado, proponer, textos, registro }) => {
      const no = await proponer(llave);
      assert.strictEqual(no.ok, false, `${nombre}: ${JSON.stringify(no)}`);
      assert.strictEqual(no.codigo, 'rechazada', nombre);
      assert.match(no.message, motivo, nombre);
      assert.strictEqual(ado.st.pedidos.length, 0, `${nombre}: no se abrió ningún pedido`);
      assert.ok(nube.pedidos.length > 0, `${nombre}: la llave se probó contra la nube`);
      sinSecreto([...textos, ...registro], SECRETO_HMAC, FIRMA_SAS);
    });
  }
  // una SAS con permisos propios de lectura se rechaza sin salir a la red
  const nube = await nubeFalsa(SOLO_CREA_AZURE);
  await conBuzon({ nube }, async ({ ado, proponer, textos }) => {
    const no = await proponer({ ...LLAVE_AZURE, sas: `sv=2021-08-06&sr=c&sp=rl&sig=${FIRMA_SAS}` });
    assert.strictEqual(no.ok, false, JSON.stringify(no));
    assert.match(no.message, /permiten más que escribir/);
    assert.strictEqual(nube.pedidos.length, 0, 'sin red');
    assert.strictEqual(ado.st.pedidos.length, 0);
    sinSecreto(textos, FIRMA_SAS);
  });
});

test('A452 Buzon_SoloCrea_AbreElPedidoConLaFecha_SinMostrarElSecreto — la que sólo crea va al perfil, tapada en todo lo demás', { skip: SIN_BACKEND, timeout: 120000 }, async () => {
  for (const [llave, como, secreto, campo] of [[LLAVE_GCS, SOLO_CREA_GCS, SECRETO_HMAC, 'secret'], [LLAVE_AZURE, SOLO_CREA_AZURE, FIRMA_SAS, 'sas']]) {
    const nube = await nubeFalsa(como);
    // la de hoy trae datos que el formulario no tiene (tenant): quedan
    await conBuzon({ nube, llaveDeHoy: { cuenta: 'vieja', contenedor: 'corridas', sas: 'sig=vieja', vence: '2026-11-01', tenant: 'tenant-acme', rotar: 'pasos' } }, async ({ ado, r, vista, revisar, proponer, textos, registro }) => {
      const antes = await vista();
      assert.strictEqual(antes.hayLlave, true);
      assert.ok(!JSON.stringify(antes).includes('sig=vieja'), 'la vista de hoy no trae el secreto de hoy');
      const rev = await revisar(llave);
      assert.strictEqual(rev.ok, true, JSON.stringify(rev));
      assert.match(rev.vistaPrevia, /••••/, 'la vista previa lleva el secreto tapado');
      const si = await proponer(llave);
      assert.strictEqual(si.ok, true, JSON.stringify(si));
      assert.strictEqual(ado.st.pedidos.length, 1, 'un pedido');
      const p = ado.st.pedidos[0];
      const archivo = JSON.parse(r.archivoEn(p.sourceRefName, 'scripts/metrics/corridas-buzon.json'));
      assert.ok(String(archivo[campo]).includes(secreto), 'el secreto va en el archivo del pedido');
      assert.strictEqual(archivo.cambiada, HOY, 'con la fecha del cambio');
      assert.strictEqual(archivo.vence, '2027-01-31');
      if (campo === 'sas') assert.strictEqual(archivo.tenant, 'tenant-acme', 'lo que el formulario no trae queda');
      sinSecreto([...textos, ...registro, p.title, p.description], secreto);
    });
  }
});

test('A452 Buzon_SinRespuestaDeLaNube_NoPropone — sin poder probar la llave, no se propone', { skip: SIN_BACKEND, timeout: 120000 }, async () => {
  await conBuzon({ nube: null }, async ({ ado, proponer, textos, registro }) => {
    const no = await proponer(LLAVE_GCS);
    assert.strictEqual(no.ok, false, JSON.stringify(no));
    assert.strictEqual(no.codigo, 'sin_probar');
    assert.match(no.message, /no se pudo probar la llave/);
    assert.strictEqual(ado.st.pedidos.length, 0);
    sinSecreto([...textos, ...registro], SECRETO_HMAC);
  });
});

// 🔴 Falla con (revisión de Fable): la lectura dada por prefijo, que sólo se ve bajo la carpeta de una máquina; un secreto
// puesto por error en otro campo de la llave de hoy, que llegaba a la pantalla; y un cuerpo vacío, que daba 500.
test('A452 Buzon_LecturaPorPrefijo_CampoMalPuesto_CuerpoVacio — los bordes que marcó la revisión', { skip: SIN_BACKEND, timeout: 120000 }, async () => {
  const espejo = tmp('a452-espejo-');
  fs.mkdirSync(path.join(espejo, 'maq-a-11111111'));
  const nube = await nubeFalsa((m, ruta) => (m === 'GET' && ruta.startsWith('/buzon-acme/maq-a-11111111/') ? [404, 'NoSuchKey'] : [403, 'AccessDenied']));
  const malPuesto = `sig=${FIRMA_SAS}`;
  await conBuzon({ nube, espejo, llaveDeHoy: { cuenta: malPuesto, contenedor: 'corridas', sas: 'sig=vieja', vence: '2026-11-01' } }, async ({ ado, entrar, token, escribir, vista, proponer, textos }) => {
    const v = await vista();
    assert.strictEqual(v.cuenta, null, 'un valor sin la forma de su campo no se muestra');
    const no = await proponer(LLAVE_GCS);
    assert.strictEqual(no.ok, false, JSON.stringify(no));
    assert.match(no.message, /puede leer objetos/, 'la lectura bajo la carpeta de una máquina');
    assert.ok(nube.pedidos.some((x) => x.ruta.startsWith('/buzon-acme/maq-a-11111111/')), 'se probó bajo la carpeta de la máquina');
    assert.strictEqual(ado.st.pedidos.length, 0);
    const lead = await entrar(LEAD); const tok = await token(lead);
    for (const ruta of ['/api/config/buzon/revisar', '/api/config/buzon/proponer']) {
      const r = await escribir(ruta, lead, tok, 'null');
      assert.strictEqual(r.status, 200, `${ruta} con un cuerpo vacío: ${r.texto}`);
      assert.strictEqual(r.json.ok, false);
    }
    sinSecreto(textos, FIRMA_SAS);
  });
});

// ── los modos de trabajo: un modo mal armado no se revisa ni se propone ──────────────────
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const modo = (id, f = () => {}) => { const m = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((x) => x.id === id))); f(m); return m; };
const conModos = (work_modes) => ({ ...TR_BASE, work_modes });
const MAL_ARMADOS = [
  ['aprobar el plan sin armarlo', { improvement: modo('improvement', (m) => { m.steps.plan.on = false; }) }, /necesita «plan»/],
  ['un paso del núcleo apagado', { improvement: modo('improvement', (m) => { m.steps.implement.on = false; }) }, /es del núcleo: no se apaga/],
  ['dos predeterminados', { improvement: modo('improvement', (m) => { m.default = true; }) }, /hay 2 modos predeterminados/],
  ['un nombre repetido', { improvement: modo('improvement', (m) => { m.name = 'Urgencia'; }) }, /se llama igual que/],
];

// 🔴 Falla sin `problemasDeModos` en `revisarSeccion` («Revisar» lo da por bueno) o en `validarTexto` («Proponer» lo deja pasar)
test('Modos_UnModoMalArmadoNoSeRevisaNiSePropone', async () => {
  await conPerfil({ layer: capa(ORG.WORK_MODES_SINCE) }, async ({ revisar, proponer }) => {
    for (const [que, wm, motivo] of MAL_ARMADOS) {
      const r = await revisar('repos', conModos(wm));
      assert.strictEqual(r.ok, false, que); assert.strictEqual(r.texto, null, que);
      assert.deepStrictEqual([...new Set(r.problems.map((p) => p.path))], ['work_modes'], que);
      assert.match(r.problems.map((p) => p.message).join('\n'), motivo, que);
      const p = await proponer('repos', ORG.formatJson(conModos(wm)));
      assert.strictEqual(p.ok, false, que); assert.match(p.message, motivo, que);
    }
  });
});

test('Modos_UnoSanoPasa', async () => {
  await conPerfil({ layer: capa(ORG.WORK_MODES_SINCE) }, async ({ revisar, proponer }) => {
    const r = await revisar('repos', conModos({ improvement: modo('improvement', (m) => { m.steps['live-check'].on = true; }) }));
    assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
    assert.match((await proponer('repos', r.texto)).message, PASO_EL_PORTON);
  });
});

// 🔴 Falla sin la comparación con la base: un modo roto a mano trabaría el cambio de la cobertura y el de otro modo
test('Modos_UnoRotoAManoNoTrabaALosDemas', async () => {
  const roto = modo('improvement', (m) => { m.steps.plan.on = false; });
  await conPerfil({ repos: conModos({ improvement: roto }), layer: capa(ORG.WORK_MODES_SINCE) }, async ({ revisar, proponer }) => {
    const otra = await revisar('cobertura', { coverage: { min_touched_lines_pct: 70 } });
    assert.strictEqual(otra.ok, true, JSON.stringify(otra.problems));
    assert.match((await proponer('cobertura', otra.texto)).message, PASO_EL_PORTON);
    const sano = await revisar('repos', conModos({ improvement: roto, urgent: modo('urgent', (m) => { m.steps.reviewers.on = true; }) }));
    assert.strictEqual(sano.ok, true, JSON.stringify(sano.problems));
    const peor = await revisar('repos', conModos({ improvement: roto, urgent: modo('urgent', (m) => { m.steps.implement.on = false; }) }));
    assert.strictEqual(peor.ok, false);
    assert.strictEqual(peor.problems.length, 1, 'sólo el que agrega este cambio');
    assert.match(peor.problems[0].message, /modo «urgent»/);
    const arreglado = await revisar('repos', conModos({ improvement: modo('improvement') }));
    assert.strictEqual(arreglado.ok, true, JSON.stringify(arreglado.problems));
  });
});

test('T21 Configuracion_SeccionModosConEnlace @story-9.16 @ac-22 — la sección dice su estado y lleva a la página; ni campos ni «Proponer»', async () => {
  const s = ORG.seccionPorId('modos');
  assert.deepStrictEqual([s.archivo, s.repo, s.lector, s.claves, s.idCorto], ['team-repos.json', 'perfil', 'team-repos.js', ['work_modes'], 'repos']);
  for (const [extra, says] of [[{}, null], [{ soloLectura: true, motivo: 'todavía apagados' }, 'todavía apagados']]) {
    const p = await pantallaFalsa([{ ...seccionPerfil('modos', {}), ...extra }]);
    assert.strictEqual(p.error, null);
    const nodes = p.todo(p.sec('modos'));
    assert.ok(nodes.some((n) => n.tag === 'a' && n.attrs.href === '/como-trabaja/modos'), 'el enlace a su página');
    assert.deepStrictEqual(nodes.filter((n) => ['button', 'input', 'select', 'textarea'].includes(n.tag)).map((n) => n.textContent), [], 'sin formulario propio');
    if (says) assert.ok(p.textoDe('modos').includes(says), 'por qué no se puede cambiar todavía');
  }
});
