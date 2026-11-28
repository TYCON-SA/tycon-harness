'use strict';
// site-config-local-time.test.js — Configuración dice sus momentos en la hora de quien mira, como el resto del sitio.
//
// 🔴 Falla con: la última noticia de cada máquina en UTC (el día del nombre de su carpeta o de la fecha del archivo) y
// el aviso «se muestra el último bueno … desde HH:MM UTC», al lado de un sitio que dice todo en la hora de quien mira.
// La pestaña la dibuja el navegador con un JSON: el servidor manda el instante aparte, junto al texto en UTC de
// siempre, y el guion cambia el pedazo en UTC por la hora de quien mira con el formateador de site.js; sin él, el texto
// queda como vino. El día que declara la máquina es un día del calendario: se dice con el formato del sitio, sin zona.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ORG = require(path.join(__dirname, '..', 'lib', 'org-config.js'));
const BA = 'America/Argentina/Buenos_Aires';

function formateadorDelSitio() {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'site', 'static', 'site.js'), 'utf8');
  const ctx = { document: { documentElement: { setAttribute() {}, removeAttribute() {}, lang: 'es' }, addEventListener() {}, querySelectorAll: () => [] }, localStorage: { getItem: () => null }, Intl, Date };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx);
  // la zona de quien mira, fija para la prueba (salvo que el llamado pida otra, como UTC para un día del calendario)
  return (iso, forma, idioma, zona) => ctx.horaLocalDelSitio(iso, forma, idioma, zona || BA);
}

test('K1 MomentoEnElTexto — cambia el pedazo en UTC por la hora de quien mira; sin formateador, queda como vino', () => {
  const f = formateadorDelSitio();
  // el pedazo como lo arma el servidor (views.hora)
  const utc = require(path.join(__dirname, '..', 'site', 'views.js')).hora(Date.parse('2026-11-28T02:00:00Z'));
  assert.strictEqual(utc, '2026-11-28 02:00 UTC');
  const texto = `se muestra el último bueno: operations.json no valida desde ${utc} (sin people)`;
  assert.strictEqual(ORG.momentoEnElTexto(texto, utc, '2026-11-28T02:00:00.000Z', 'fechaHora', 'es', undefined, f),
    'se muestra el último bueno: operations.json no valida desde 27 nov 2026, 23:00 (sin people)');
  assert.strictEqual(ORG.momentoEnElTexto('2026-11-28 (según el archivo)', '2026-11-28', '2026-11-28T02:00:00.000Z', 'fecha', 'es', undefined, f), '27 nov 2026 (según el archivo)');
  // un día del calendario, en UTC: nunca se corre de fecha
  assert.strictEqual(ORG.momentoEnElTexto('2026-11-28', '2026-11-28', '2026-11-28T12:00:00Z', 'fecha', 'en', 'UTC', f), 'Nov 28, 2026');
  assert.strictEqual(ORG.momentoEnElTexto(texto, utc, '2026-11-28T02:00:00.000Z', 'fechaHora', 'es', undefined, null), texto, 'sin el sitio, el texto de siempre');
  assert.strictEqual(ORG.momentoEnElTexto(texto, '2026-11-28 03:00 UTC', '2026-11-28T02:00:00.000Z', 'fechaHora', 'es', undefined, f), texto, 'si el pedazo no está, nada cambia');
  assert.strictEqual(ORG.momentoEnElTexto(texto, utc, null, 'fechaHora', 'es', undefined, f), texto, 'sin instante, nada cambia');
});

test('K2 Versiones_ConSuMomento — la carpeta con fecha y la fecha del archivo traen el instante; el día declarado, no', () => {
  const espejo = fs.mkdtempSync(path.join(os.tmpdir(), 'site-config-momento-'));
  try {
    const pon = (maq, carpeta, doc) => { const d = path.join(espejo, maq, 'registros', carpeta || ''); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'place.json'), JSON.stringify(doc)); };
    pon('maq-a', 'v20261015T020000000Z', { install: { version: '2026.10.15.48' } });
    pon('maq-b', '', { install: { version: '2026.10.15.48' }, day: '2026-10-15' });
    pon('maq-c', '', { install: { version: '2026.10.15.48' } });
    pon('maq-d', 'v20261315T250000000Z', { install: { version: '2026.10.15.48' } });
    const filas = ORG.versionesDeMaquinas({ espejo, versionImagen: '2026.10.15.48', ahora: Date.parse('2026-10-16T12:00:00Z') });
    const por = Object.fromEntries(filas.map((f) => [f.maquina, f]));
    assert.strictEqual(por['maq-a'].momento, '2026-10-15T02:00:00.000Z', 'el instante del nombre de la carpeta');
    assert.strictEqual(por['maq-b'].momento, null, 'el día que declara la máquina es un día, no un instante');
    assert.strictEqual(por['maq-b'].dia, '2026-10-15');
    assert.strictEqual(por['maq-c'].momento, new Date(fs.statSync(path.join(espejo, 'maq-c', 'registros', 'place.json')).mtimeMs).toISOString(), 'la fecha del archivo, entera');
    assert.strictEqual(por['maq-d'].momento, null, 'un nombre de carpeta que no es una fecha (mes 13, hora 25) no da instante');
  } finally { fs.rmSync(espejo, { recursive: true, force: true }); }
});

test('K3 Guion_LoUsa — la última noticia, el texto de cada máquina y el aviso del último bueno', () => {
  const guion = ORG.pantalla('es');
  const fuente = fs.readFileSync(path.join(__dirname, '..', 'lib', 'org-config.js'), 'utf8');
  assert.ok(/\$\{momentoEnElTexto\.toString\(\)\}/.test(fuente), 'el guion lleva la función, tal cual');
  assert.match(fuente, /dia: momentoEnElTexto\(v\.diaTexto, v\.dia,/, 'la última noticia');
  assert.match(fuente, /texto: v\.estado === 'sin_noticias' \? momentoEnElTexto\(v\.texto, v\.dia,/, 'sólo el texto «sin noticias desde …»: otro texto puede citar lo que la máquina informó');
  assert.match(fuente, /momentoEnElTexto\(ex\.ultimoBueno, ex\.ultimoBuenoHoraUtc, ex\.ultimoBuenoDesde, 'fechaHora'/, 'el aviso del último bueno');
  // las máquinas por confirmar y las ocultas dicen su día con el mismo formato que la tabla (un día, en UTC)
  assert.match(fuente, /momentoEnElTexto\(m\.dia, m\.dia, m\.dia \+ 'T12:00:00Z', 'fecha', IDIOMA, 'UTC'\)/);
  assert.match(fuente, /momentoEnElTexto\(m\.el, m\.el, m\.el \+ 'T12:00:00Z', 'fecha', IDIOMA, 'UTC'\)/);
  const cfg = fs.readFileSync(path.join(__dirname, '..', 'site', 'tabs', 'config.js'), 'utf8');
  assert.match(cfg, /extras\.ultimoBuenoDesde = /, 'el servidor manda el instante del último bueno');
  assert.match(cfg, /extras\.ultimoBuenoHoraUtc = /, 'y el pedazo en UTC que lo dice');
  assert.doesNotThrow(() => new vm.Script(guion), 'el guion se lee entero');
  assert.match(guion, /function momentoEnElTexto\(texto, utc, iso, forma, idioma, zona, formatear\)/, 'la función va en el guion');
});
