'use strict';
// site-demo-band-mobile.test.js — la franja de la demostración entra en el celular, con «Ver como» y su botón a la vista.
//
// 🔴 Falla con: a 390 px de ancho, el formulario «Ver como» y su botón «Cambiar» llegan a 433 px: la franja esconde lo
// que sobra y el botón queda fuera de la vista. En una pantalla angosta el rótulo «Ver como» queda sólo para el lector
// de pantalla, y el título y el selector se achican; el formulario entero queda dentro de la pantalla.
// Con Chrome (TYCON_CHROME, o el de siempre en la Mac) lo mide de verdad; sin él, mira las reglas de la hoja.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SITE = path.join(__dirname, '..', 'site');
const demo = require(path.join(SITE, 'demo.js'));
const CSS = fs.readFileSync(path.join(SITE, 'static', 'site.css'), 'utf8');

function chrome() {
  if (process.env.TYCON_CHROME === '0') return null;
  for (const c of [process.env.TYCON_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']) if (c && fs.existsSync(c)) return c;
  return null;
}

test('D1 FranjaDemo_ElRotuloQuedaParaElLector — el texto del rótulo va en su propio elemento', () => {
  const html = demo.marcarPagina('<html><head><title>x</title></head><body><p>hola</p></body></html>', { idioma: 'es', como: 'mantenedor', url: new URL('http://sitio/horas') });
  assert.match(html, /<label><span class="franja-rotulo">Ver como<\/span> <select name="como">/);
  // en una pantalla angosta: el rótulo, oculto a la vista y no al lector; el formulario puede achicarse
  const angosta = /@media \(max-width:480px\)\{([^@]*)\}/.exec(CSS);
  assert.ok(angosta, 'una regla para pantallas de hasta 480 px');
  assert.match(angosta[1], /\.franja-demo \.franja-rotulo\{[^}]*clip:rect\(0,0,0,0\)/, 'el rótulo, sólo para el lector de pantalla');
  assert.match(angosta[1], /\.franja-demo form\{[^}]*min-width:0/, 'el formulario puede achicarse');
});

test('D2 FranjaDemo_EntraEnElCelular — medido con Chrome en la página del sitio: a 390, 360 y 320 px, el formulario y su botón dentro', (t) => {
  const bin = chrome();
  if (!bin) { t.diagnostic('NO MEDIDO: no hay Chrome en esta máquina (TYCON_CHROME lo apunta)'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-franja-'));
  try {
    // la hoja como la sirve el sitio: la base y las fichas del tablero, y después la propia, con su letra
    const { CSS_BASE, CSS_CHIPS } = require(path.join(__dirname, '..', 'nightly', 'dashboard', 'common.js'));
    const fuentes = `file://${path.join(SITE, 'static', 'fonts')}/`;
    fs.writeFileSync(path.join(dir, 'site.css'), `${CSS_BASE}\n${CSS_CHIPS}\n${CSS.split('/static/fonts/').join(fuentes)}`);
    const views = require(path.join(SITE, 'views.js'));
    const medir = '<script>window.addEventListener("load",function(){setTimeout(function(){var f=document.querySelector(".franja-demo form"),b=f.querySelector("button"),t=document.querySelector(".franja-demo b");'
      + 'parent.postMessage(JSON.stringify({vw:document.documentElement.clientWidth,form:Math.round(f.getBoundingClientRect().right),boton:Math.round(b.getBoundingClientRect().right),botonAncho:Math.round(b.getBoundingClientRect().width),titulo:Math.round(t.getBoundingClientRect().width)}),"*")},300)})</script>';
    const base = views.layout({ quien: { rol: 'maintainer' }, idioma: 'es' }, 'Horas y tokens', '<p>Horas y tokens</p>')
      // las direcciones del sitio, a los archivos locales (la página carga lo mismo que la real)
      .replace('href="/static/site.css"', 'href="site.css"').replace('src="/static/site.js"', `src="file://${path.join(SITE, 'static', 'site.js')}"`).replace('</body>', `${medir}</body>`);
    fs.writeFileSync(path.join(dir, 'pagina.html'), demo.marcarPagina(base, { idioma: 'es', como: 'mantenedor', url: new URL('http://sitio/horas') }));
    const anchos = [390, 360, 320];
    fs.writeFileSync(path.join(dir, 'marco.html'), `<!doctype html><html><body style="margin:0">${anchos.map((a) => `<iframe src="pagina.html" style="width:${a}px;height:600px;border:0;display:block"></iframe>`).join('')}`
      + '<pre id="r"></pre><script>var r=[];window.addEventListener("message",function(e){r.push(e.data);document.getElementById("r").textContent="["+r.join(",")+"]"})</script></body></html>');
    const r = spawnSync(bin, ['--headless=new', '--use-mock-keychain', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${path.join(dir, 'perfil')}`,
      '--allow-file-access-from-files', '--window-size=500,2000', '--virtual-time-budget=5000', '--dump-dom', `file://${path.join(dir, 'marco.html')}`], { encoding: 'utf8', timeout: 60000 });
    const m = /<pre id="r">([^<]*)<\/pre>/.exec(r.stdout || '');
    assert.ok(m && m[1], `Chrome no devolvió la medida: ${(r.stderr || '').slice(0, 200)}`);
    const medidas = JSON.parse(m[1].replace(/&quot;/g, '"'));
    assert.deepStrictEqual(medidas.map((v) => v.vw).sort((a, b) => b - a), anchos, 'los tres anchos');
    for (const v of medidas) {
      assert.ok(v.form <= v.vw, `a ${v.vw} px el formulario llega a ${v.form}`);
      assert.ok(v.boton <= v.vw && v.botonAncho > 20, `a ${v.vw} px el botón llega a ${v.boton} (ancho ${v.botonAncho})`);
      assert.ok(v.titulo > 20, `a ${v.vw} px el título se ve (ancho ${v.titulo})`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
