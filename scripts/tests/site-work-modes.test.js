'use strict';
/*
 * site-work-modes.test.js — la página «Modos de trabajo» del sitio de la organización: cada modo dibujado, sólo para
 * quien mantiene y sólo para mirar.
 *
 * Los datos salen del lector de «Cómo trabaja» (skills/tycon-pipeline/scripts/lib/how-it-works.js, `readWorkModes`);
 * la página (scripts/site/tabs/work-modes-page.js) los dibuja con una sola función, la misma en el servidor y en el
 * navegador. Las pruebas del sitio corren sobre el servidor de prueba con una sesión real del emisor local. Nombres
 * inventados.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPTS = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts');
const HIW = () => require(path.join(SCRIPTS, 'lib', 'how-it-works.js'));
const WM = () => require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const PAGE = () => require(path.join(ROOT, 'scripts', 'site', 'tabs', 'work-modes-page.js'));
const HIW_TAB = () => require(path.join(ROOT, 'scripts', 'site', 'tabs', 'how-it-works.js'));
const TX = () => require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
const H = require('./lib/site-harness.js');
const { modesOff } = require(path.join(SCRIPTS, 'tests', 'lib', 'mode-run.js'));
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const { enCastellano } = require('./lib/spanish-text.js');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const LEAD = 'lead@acme.example';
const DEV = 'dev.a@acme.example';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const T = (k, v, idioma = 'es') => TX().t(idioma, k, v);

function git(dir, ...a) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@acme.example', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@acme.example', GIT_AUTHOR_DATE: '2026-10-16T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-16T12:00:00Z' } });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

/** Una carpeta con `archivos` (texto o JSON); con `repo`, además un repo git con un commit. */
function carpeta(archivos, { repo = false } = {}) {
  const d = tmp('wm-');
  for (const [rel, c] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), typeof c === 'string' ? c : `${JSON.stringify(c, null, 2)}\n`);
  }
  if (repo) { git(d, 'init', '-q', '-b', 'main'); git(d, 'add', '-A'); git(d, 'commit', '-q', '--allow-empty', '-m', 'base'); }
  return d;
}

// ── un perfil con modos de la organización (inventados) ──
const REPOS = (modos) => ({ version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' }, profile: { platform: 'azure', org: 'acme', project: 'Main Project', repo: 'team-profile' }, operations: { platform: 'azure', org: 'acme', project: 'Main Project', repo: 'team-operations' }, work_modes: modos });
// uno propio y predeterminado, con una acción antes de «Armar el plan», que aprueba el plan con la revisión automática
const LIVIANO = { version: 1, id: 'revision-liviana', name: 'Revisión liviana', default: true, delegate: true, story: 'short', steps: {
  'validate-story': { on: false }, plan: { on: true, actions: { before: [{ action: 'acme-pagos/avisar', stop_on_fail: true }], after: [] } },
  'approve-plan': { on: true, checks: { by_person: false } }, 'plan-review': { on: true, max_rounds: 1 }, reviewers: { on: true, max_rounds: 2 }, 'adversarial-pass': { on: false }, 'live-check': { on: false } } };
const MODOS = { 'new-feature': { version: 1, id: 'new-feature', name: 'Funcionalidad nueva', default: false }, 'revision-liviana': LIVIANO, viejo: { version: 1, id: 'viejo', name: 'Viejo', archived: true } };
const perfil = ({ modos = MODOS, repo = false, reposExtra = {} } = {}) => carpeta({
  'team-profile.json': { packs: { default: 'all' } },
  'team-repos.json': { ...REPOS(modos), ...reposExtra },
  'packs/acme-pagos/pack.json': { name: 'acme-pagos', description: 'Los revisores del cobro.', agents: 'agents', reviewers: [], extraActions: [{ id: 'avisar', name: 'Avisar al canal', run: ['node', 'avisar.js'] }] },
}, { repo });

const modelo = (profileDir) => HIW().buildModel({ treeDir: ROOT, profileDir, live: true });
const pagina = (profileDir, op = {}) => PAGE().renderPage(modelo(profileDir).modos, { idioma: 'es', live: true, ...op });
// lo dibujado de un modo, con la ficha abierta en `paso`
const dibujo = (modos, key, paso = null, idioma = 'es') => {
  const m = modos.list.map(PAGE().vistaDe).find((x) => x.key === key);
  const t = (k, v) => (TX().TEXTOS[k] ? TX().t(idioma, k, v) : k);
  return PAGE().drawMode(m, { t, open: paso, loops: PAGE().VUELTAS, base: PAGE().BASE, editable: false });
};
// las tarjetas, en orden, con su paso y su texto
const tarjetas = (html) => [...html.matchAll(/<a class="(wm-tarjeta|wm-parada)([^"]*)"[^>]*data-paso="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
  .map((x) => ({ clase: x[1] + x[2], paso: x[3], html: x[4], nombre: ((/<span class="wm-nom">([^<]*)/.exec(x[4]) || [])[1] || '').trim() }));
const sinMarcas = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// ════════════════════════════════════════ el sitio ════════════════════════════════════════

/** El sitio con la página; `perfilDir` es el clon del perfil (o null, sin repo del equipo). */
async function conSitio({ perfilDir = null, estado = null, live = true }, fn) {
  let emisor = null; let h = null;
  try {
    emisor = await arrancarEmisor();
    const { validarConfiguracion } = require(path.join(H.SITE, 'server.js'));
    const conPerfil = perfilDir || estado ? { SITE_PROFILE_REPO: 'https://git.acme.example/team-profile.git', SITE_PROFILE_TOKEN: 'tok-perfil' } : {};
    const envSitio = H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, ...conPerfil });
    const cfg = validarConfiguracion(envSitio).cfg;
    const fuentes = H.fuentesFijas({ config: { version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, people: { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } } });
    fuentes.clones = () => ({ operaciones: null, perfil: perfilDir ? { dir: perfilDir } : estado });
    const anotado = [];
    const rutasExtra = PAGE().crearRutas({ cfg, fuentes, live, log: (l) => anotado.push(l) });
    h = await H.arrancarSitio({ env: envSitio, fuentes, rutasExtra });
    const entrar = async (email) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion;
    await fn({ h, entrar, anotado });
  } finally { await Promise.allSettled([h, emisor].filter(Boolean).map((s) => s.cerrar())); }
}

test('T4 ModosPagina_ActivosArchivadosYDev403 @story-9.16 @ac-4 — quien mantiene ve los activos y los archivados plegados; el dev, 403 sin datos', async () => {
  await conSitio({ perfilDir: perfil({ repo: true }) }, async ({ h, entrar }) => {
    const lead = await entrar(LEAD);
    const p = await h.pedir(PAGE().BASE, { cookie: lead });
    assert.strictEqual(p.status, 200);
    const pestanas = /<nav class="wm-modos"[^>]*>([\s\S]*?)<\/nav>/.exec(p.texto)[1];
    assert.deepStrictEqual([...pestanas.matchAll(/data-modo="([^"]+)"/g)].map((x) => x[1]), ['revision-liviana', 'new-feature', 'improvement', 'small-change', 'urgent'], 'los activos, el predeterminado primero');
    assert.match(pestanas, /data-modo="revision-liviana" aria-current="page">Revisión liviana <span class="ct-chip">predeterminado<\/span>/, 'el predeterminado, marcado y abierto');
    assert.match(p.texto, /<details class="wm-archivados"><summary>[^<]*<\/summary><ul><li>Viejo<\/li><\/ul><\/details>/, 'el archivado, aparte y plegado');
    assert.ok(!pestanas.includes('Viejo'), 'el archivado no está entre los activos');
    assert.match(p.texto, /<script src="\/static\/modos-de-trabajo\.js\?l=es" defer><\/script>/, 'con su guion');
    const g = await h.pedir('/static/modos-de-trabajo.js?l=es', { cookie: lead });
    assert.strictEqual(g.status, 200);
    assert.match(g.texto, /var drawMode = function drawMode\(m, o\)/);
    const dev = await entrar(DEV);
    for (const ruta of [PAGE().BASE, `${PAGE().BASE}?modo=revision-liviana`, '/static/modos-de-trabajo.js']) {
      const r = await h.pedir(ruta, { cookie: dev });
      assert.strictEqual(r.status, 403, ruta);
      assert.ok(!/Revisión liviana|wm-datos|drawMode/.test(r.texto), `${ruta}: ningún dato del equipo`);
    }
  });
  // «Cómo trabaja», con los modos prendidos, trae el enlace a la página
  const hiw = HIW().buildModel({ treeDir: ROOT, profileDir: null, live: true });
  const html = HIW_TAB().renderPage(hiw, { idioma: 'es', publicRepo: 'https://github.com/acme/harness', version: 'v' });
  assert.ok(html.includes(`<a href="${PAGE().BASE}">${esc(T('editorModos.enlace'))}</a>`), 'el enlace en «Cómo trabaja»');
});

test('ModosPagina_Apagados @story-9.16 @ac-28 — con los modos apagados, la página lo dice y no promete nada', async (t) => {
  modesOff(t);
  await conSitio({ perfilDir: perfil({ repo: true }), live: false }, async ({ h, entrar }) => {
    const p = await h.pedir(PAGE().BASE, { cookie: await entrar(LEAD) });
    assert.strictEqual(p.status, 200);
    assert.ok(p.texto.includes(esc(T('editorModos.apagados'))));
    assert.ok(!/wm-dibujo|wm-datos|modos-de-trabajo\.js|Revisión liviana/.test(p.texto), 'ni dibujo, ni datos, ni guion');
  });
  // la página sigue la constante de «Cómo trabaja», sin variable ni opción propia
  assert.strictEqual(HIW().LIVE, false, 'sin fechas, apagados');
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'tabs', 'work-modes-page.js'), 'utf8'), /live = HIW\(\)\.LIVE \}\)/);
  const html = HIW_TAB().renderPage(HIW().buildModel({ treeDir: ROOT, profileDir: null }), { idioma: 'es', publicRepo: 'https://github.com/acme/harness', version: 'v' });
  assert.ok(!html.includes(PAGE().BASE), 'apagados, «Cómo trabaja» no trae el enlace');
});

// ════════════════════════════════════════ el dibujo ════════════════════════════════════════

test('T5 Dibujo_DiezTarjetasConElNombreDeLasPantallas @story-9.16 @ac-5 — los pasos de MODE_STEPS en orden, con los nombres de las pantallas y quién los hace', () => {
  const { modos } = modelo(null);
  const ids = WM().MODE_STEPS.map((s) => s.id);
  for (const m of modos.list) {
    const html = dibujo(modos, m.key);
    const ts = tarjetas(html);
    assert.deepStrictEqual(ts.map((x) => x.paso), ids, `${m.key}: los once pasos, en el orden de MODE_STEPS`);
    assert.strictEqual(ts.filter((x) => x.clase.startsWith('wm-tarjeta')).length, 10, `${m.key}: diez tarjetas`);
    assert.strictEqual(ts.find((x) => x.paso === 'approve-plan').clase.split(' ')[0], 'wm-parada', `${m.key}: «Aprobar el plan» es la parada`);
    for (const x of ts) assert.strictEqual(x.nombre, esc(T(`paso.${x.paso}`)), `${m.key}/${x.paso}: el nombre de la pantalla`);
    // la caja «El plan» abarca desde «Armar el plan» hasta la parada
    const fila = (id) => ids.indexOf(id) + 1;
    assert.ok(html.includes(`<div class="wm-caja" style="grid-row:${fila('plan')}/${fila('approve-plan') + 1}"><span>${esc(T('editorModos.elPlan'))}</span></div>`), `${m.key}: la caja «El plan»`);
    // quién lo hace, en cada tarjeta prendida
    for (const s of m.drawing.steps.filter((x) => x.on && x.id !== 'approve-plan')) {
      assert.ok(ts.find((x) => x.paso === s.id).html.includes(`<span class="wm-quien">${esc(T(`editorModos.quien.${s.who}`))}</span>`), `${m.key}/${s.id}: quién lo hace`);
    }
  }
  // «Revisar el plan» tiene su nombre en los dos idiomas; ningún paso con dos nombres en la página
  for (const idioma of ['es', 'en']) assert.ok(TX().TEXTOS['paso.plan-review'][idioma], `paso.plan-review en ${idioma}`);
  const todos = ids.map((id) => T(`paso.${id}`));
  assert.strictEqual(new Set(todos).size, ids.length, 'un nombre por paso');
  // los datos del modo dicen los pasos con los mismos nombres
  const mejora = sinMarcas(dibujo(modos, 'improvement'));
  for (const id of ['plan-review', 'live-check', 'adversarial-pass']) assert.ok(mejora.includes(T(`paso.${id}`)), `la línea de Mejora nombra ${id} como la tarjeta`);
});

test('T6 Dibujo_ApagadosYCandados @story-9.16 @ac-6 — lo apagado se ve y dice «no lo hace»; los cuatro del núcleo, con candado', () => {
  const { modos } = modelo(null);
  const ts = tarjetas(dibujo(modos, 'small-change'));
  const m = modos.list.find((x) => x.key === 'small-change');
  for (const s of m.drawing.steps.filter((x) => !x.on && !m.rises.some((r) => r.adds.includes(x.id)))) {
    const x = ts.find((y) => y.paso === s.id);
    assert.ok(x, `${s.id}: no desaparece`);
    assert.match(x.clase, /\bapagada\b/, `${s.id}: apagada`);
    assert.ok(x.html.includes(esc(T('editorModos.noLoHace'))), `${s.id}: «no lo hace»`);
  }
  const candados = ts.filter((x) => x.html.includes('wm-candado'));
  assert.deepStrictEqual(candados.map((x) => x.paso), ['start', 'implement', 'run-tests', 'prepare-commit'], 'cuatro candados');
  for (const x of candados) assert.ok(x.html.includes(`<span class="wm-oculto">${esc(T('editorModos.candado'))}</span>`), `${x.paso}: «un modo no lo puede apagar», para el lector de pantalla`);
  assert.match(T('editorModos.candado'), /un modo no lo puede apagar/);
});

test('T7 Dibujo_VueltasConSuTope @story-9.16 @ac-7 — una caja por paso con vueltas, con cuándo y cuántas veces; apagado, no sale', () => {
  const { modos } = modelo(null);
  const vueltas = (key) => [...dibujo(modos, key).matchAll(/<div class="wm-vuelta [^"]*"[^>]*><span>([^<]*)<\/span><\/div>/g)].map((x) => x[1]);
  assert.deepStrictEqual(vueltas('new-feature'), [esc(T('editorModos.vuelta.plan-review', { veces: '3 veces' })), esc(T('editorModos.vuelta.run-tests', { veces: '3 veces' })), esc(T('editorModos.vuelta.reviewers', { veces: '3 veces' }))], 'tres cajas');
  assert.match(vueltas('new-feature').join(' '), /si hay observaciones, hasta 3 veces.*si hay errores, hasta 3 veces.*si hay hallazgos, hasta 3 veces/);
  assert.deepStrictEqual(vueltas('urgent'), ['si hay errores, hasta 1 vez'], 'Urgencia: una vuelta, en singular');
  assert.deepStrictEqual(vueltas('small-change'), ['si hay errores, hasta 3 veces'], 'Cambio chico: sólo la de las pruebas');
  // el tope sale de max_rounds del modo
  const org = modelo(perfil()).modos;
  const deOrg = [...dibujo(org, 'revision-liviana').matchAll(/<div class="wm-vuelta [^"]*"[^>]*><span>([^<]*)<\/span>/g)].map((x) => x[1]);
  assert.deepStrictEqual(deOrg, ['si hay observaciones, hasta 1 vez', 'si hay errores, hasta 3 veces', 'si hay hallazgos, hasta 2 veces']);
  // en el teléfono, la vuelta va como un renglón debajo de su paso
  assert.ok(tarjetas(dibujo(modos, 'urgent')).find((x) => x.paso === 'run-tests').html.includes('<span class="wm-vuelta-linea">↺ si hay errores, hasta 1 vez</span>'));
});

test('T8 Dibujo_LoQueSumanLasReglas @story-9.16 @ac-8 — lo que suma una regla sale punteado, «a veces», sin interruptor; las reglas ilegibles, con su motivo', () => {
  const { modos } = modelo(null);
  const html = dibujo(modos, 'small-change');
  const ts = tarjetas(html);
  for (const id of ['reviewers', 'adversarial-pass']) {
    const x = ts.find((y) => y.paso === id);
    assert.match(x.clase, /\bapagada sumada\b/, `${id}: punteada`);
    assert.ok(x.html.includes(esc(T('editorModos.aVecesDelicado'))), `${id}: «a veces, si toca algo delicado»`);
  }
  assert.doesNotMatch(html, /<input|<button|role="switch"/, 'sin interruptor');
  // la ficha dice qué reglas lo suman, con su nombre
  const ficha = sinMarcas(dibujo(modos, 'small-change', 'reviewers'));
  assert.ok(ficha.includes(T('editorModos.aVeces', { regla: modos.list.find((x) => x.key === 'small-change').rises.filter((r) => r.adds.includes('reviewers')).map((r) => r.name).join(', ') })), 'la ficha nombra las reglas');
  // los datos del modo dicen lo mismo que las tarjetas
  assert.ok(sinMarcas(html).includes(T('editorModos.suma', { pasos: `${T('paso.reviewers')} ${T('editorModos.y')} ${T('paso.adversarial-pass')}` })), '«suma Revisores y Revisión a fondo si toca algo delicado»');
  // reglas ilegibles: el motivo arriba
  const ilegible = carpeta({ 'team-profile.json': {} });
  fs.mkdirSync(path.join(ilegible, 'team-repos.json'));
  const m = modelo(ilegible).modos;
  assert.ok(m.rulesError);
  assert.ok(PAGE().renderPage(m, { idioma: 'es', live: true }).includes(esc(T('modos.reglasIlegibles', { motivo: m.rulesError }))));
});

test('T9 Ficha_LoSuyoDeCadaPaso @story-9.16 @ac-9 — qué hace, casillas, vueltas, nivel y esfuerzo donde los usa, y las acciones como texto', () => {
  const { modos } = modelo(null);
  const nueva = modos.list.find((x) => x.key === 'new-feature');
  const paso = (id) => nueva.drawing.steps.find((s) => s.id === id);
  // «Probar en vivo»: sus casillas, sin nivel (lo hace la sesión del dev)
  const vivo = dibujo(modos, 'new-feature', 'live-check');
  assert.match(vivo, /<section class="wm-lado card" id="wm-ficha"/);
  assert.ok(vivo.includes(esc(T('paso.live-check.objetivo'))), 'qué hace');
  for (const c of paso('live-check').checks) assert.ok(vivo.includes(esc(T(`editorModos.casilla.${c.id}`) === `editorModos.casilla.${c.id}` ? c.name : T(`editorModos.casilla.${c.id}`))), `la casilla ${c.id}`);
  assert.ok(!vivo.includes(esc(T('editorModos.nivel'))), 'sin nivel: no lo usa');
  // «Revisores»: nivel, esfuerzo y vueltas, como los da runnersFor
  const rev = sinMarcas(dibujo(modos, 'new-feature', 'reviewers'));
  assert.ok(paso('reviewers').level, 'runnersFor le da nivel');
  assert.ok(rev.includes(`${T('editorModos.nivel')} ${T(`pantalla.nivel.${paso('reviewers').level}`)}`), 'el nivel');
  assert.ok(rev.includes(`${T('editorModos.esfuerzo')} ${T(`editorModos.esfuerzo.${paso('reviewers').effort}`)}`), 'el esfuerzo');
  assert.ok(rev.includes('si hay hallazgos, hasta 3 veces'), 'las vueltas');
  // «Armar el plan» de un modo con una acción: la acción como texto, sin campo
  const org = modelo(perfil()).modos;
  const plan = dibujo(org, 'revision-liviana', 'plan');
  assert.ok(sinMarcas(plan).includes(T('editorModos.acciones')), 'las acciones');
  assert.ok(plan.includes('Avisar al canal'), 'la acción, por su nombre');
  assert.doesNotMatch(plan, /<input|<select|<textarea|<button/, 'como texto');
  // «no disponible en <herramienta>» donde lo dice runnersFor
  const conAviso = { ...org.list.map(PAGE().vistaDe)[0] };
  conAviso.steps = conAviso.steps.map((s) => (s.id === 'reviewers' ? { ...s, unavailable: 'no disponible en Codex' } : s));
  const t = (k, v) => (TX().TEXTOS[k] ? TX().t('es', k, v) : k);
  assert.ok(PAGE().drawMode(conAviso, { t, open: 'reviewers', loops: PAGE().VUELTAS, base: PAGE().BASE, editable: false }).includes('no disponible en Codex'));
  // «Aprobar el plan» dice quién lo aprueba según la casilla `by_person` del modo
  const conQuien = (estado) => {
    const v = { ...org.list.map(PAGE().vistaDe)[0] };
    v.steps = v.steps.map((s) => (s.id === 'approve-plan' ? { ...s, on: true, checks: [{ id: 'by_person', name: 'lo aprueba una persona', state: estado }] } : s));
    return { tarjeta: tarjetas(PAGE().drawMode(v, { t, open: null, loops: PAGE().VUELTAS, base: PAGE().BASE, editable: false })).find((x) => x.paso === 'approve-plan').html,
      ficha: sinMarcas(PAGE().drawMode(v, { t, open: 'approve-plan', loops: PAGE().VUELTAS, base: PAGE().BASE, editable: false })) };
  };
  assert.ok(conQuien('si').tarjeta.includes(esc(T('editorModos.parada'))), 'por una persona: la parada de una persona');
  assert.ok(conQuien('si').ficha.includes(T('editorModos.apruebaPersona')));
  assert.ok(conQuien('no').tarjeta.includes(esc(T('editorModos.paradaRevision'))), 'sin ella: lo aprueba la revisión automática');
  assert.ok(conQuien('no').ficha.includes(T('editorModos.apruebaRevision')));
  assert.doesNotMatch(conQuien('no').ficha, /coordinadora/, 'dice sólo lo de ese modo');
  // al cerrarla el foco vuelve a la tarjeta: el guion lo pide con el paso que estaba abierto
  assert.match(PAGE().guion('es'), /data-cerrar[\s\S]*pintar\('\[data-paso="' \+ era \+ '"\]'\)/);
  assert.match(PAGE().guion('es'), /ev\.key === 'Escape'/, 'Escape la cierra');
  // la tarjeta es un enlace: se llega con Tab y Enter la abre, también sin el guion
  assert.match(vivo, /<a class="wm-tarjeta[^"]*" style="grid-row:\d+" href="\/como-trabaja\/modos\?modo=new-feature&amp;paso=live-check#wm-ficha" data-paso="live-check" aria-current="true">/);
});

test('T10 Ficha_NoPrometeLoQueNoHace @story-9.16 @ac-10 — lo que sólo se guarda no sale; ci_fix «todavía no funciona»; nunca «delega»', () => {
  const { modos } = modelo(null);
  // una casilla que sólo se guarda no se muestra
  const RF = require(path.join(SCRIPTS, 'lib', 'run-facts.js'));
  const casilla = RF.MODE_CHECKS.find((c) => c.step === 'live-check');
  const conCasilla = modelo(null).modos.list.find((x) => x.key === 'new-feature').drawing.steps.find((s) => s.id === 'live-check').checks;
  assert.ok(conCasilla.some((c) => c.id === casilla.id), 'sin la marca, la casilla sale');
  const antes = WM().MODE_CHECKS;
  try {
    WM().MODE_CHECKS = antes.map((c) => (c.id === casilla.id ? { ...c, onlyData: true } : c));
    const sin = modelo(null).modos;
    assert.ok(!sin.list.find((x) => x.key === 'new-feature').drawing.steps.find((s) => s.id === 'live-check').checks.some((c) => c.id === casilla.id), 'con la marca, el lector no la trae');
  } finally { WM().MODE_CHECKS = antes; }
  // ci_fix, con su aviso
  const ci = RF.MODE_CHECKS.find((c) => c.id === 'ci_fix');
  assert.ok(ci, 'ci_fix sigue en la tabla de casillas');
  assert.ok(sinMarcas(dibujo(modos, 'new-feature', ci.step)).includes(`${T('editorModos.casilla.ci_fix')} ${T('editorModos.todaviaNo')}`), 'Arreglar la verificación sola (todavía no funciona)');
  // un modo con delegate: true: «Implementar» lo hace la sesión del dev y la página no dice «delega»
  const dir = perfil();
  const org = modelo(dir).modos;
  const liv = org.list.find((x) => x.key === 'revision-liviana');
  assert.strictEqual(WM().readModes({ tree: dir }).active.find((x) => x.id === 'revision-liviana').delegate, true, 'el dato se conserva');
  assert.strictEqual(liv.drawing.steps.find((s) => s.id === 'implement').who, 'sesion', 'lo hace la sesión del dev');
  const html = PAGE().renderPage(org, { idioma: 'es', live: true, modo: 'revision-liviana' });
  assert.doesNotMatch(sinMarcas(html), /deleg/i, 'ninguna mención a delegar');
  for (const s of liv.drawing.steps) assert.doesNotMatch(sinMarcas(dibujo(org, 'revision-liviana', s.id)), /deleg/i, `${s.id}: ninguna mención a delegar`);
});

test('T11 Panel_DatosDelModoYLoDeSiempre @story-9.16 @ac-11 — nombre, frase, si pasa primero, sus pasos; abajo, lo de siempre', () => {
  const { modos } = modelo(null);
  const urgencia = sinMarcas(dibujo(modos, 'urgent'));
  assert.ok(urgencia.includes(T('editorModos.pasaPrimero')), 'Urgencia pasa primero en la fila');
  assert.doesNotMatch(urgencia, /[Cc]on historia|[Ss]in historia/, 'el panel no habla de si hay historia');
  // la cuenta es la del cuadro donde el dev elige el modo (`priceLine`): la misma frase, con los mismos pasos
  const propios = modelo(perfil()).modos;
  for (const [lista, m] of [...WM().FACTORY_MODES.map((x) => [modos, x]), ...WM().readModes({ text: JSON.stringify(REPOS(MODOS)) }).active.map((x) => [propios, x])]) {
    const [cuadro] = /\d+ pasos/.exec(WM().priceLine(m));
    assert.strictEqual(/\d+ pasos/.exec(sinMarcas(dibujo(lista, m.id)))[0], cuadro, `${m.id}: la página y el cuadro dicen lo mismo`);
  }
  assert.ok(sinMarcas(dibujo(modos, 'new-feature')).includes(T('editorModos.esPredeterminado')), 'el predeterminado lo dice');
  // la frase «para qué conviene», si el modo la trae
  const v = modos.list.map(PAGE().vistaDe).find((x) => x.key === 'improvement');
  const t = (k, val) => (TX().TEXTOS[k] ? TX().t('es', k, val) : k);
  assert.ok(PAGE().drawMode({ ...v, purpose: 'Para mejorar algo que ya existe.' }, { t, open: null, loops: PAGE().VUELTAS, base: PAGE().BASE, editable: false }).includes('Para mejorar algo que ya existe.'));
  // abajo, en cualquier modo
  const html = pagina(null, { modo: 'small-change' });
  assert.ok(html.includes(`<b>${esc(T('editorModos.siempre'))}</b> ${esc(T('editorModos.siempreQue'))}`));
  assert.match(T('editorModos.siempreQue'), /producción y sus claves, quién ve qué dato y lo que no se deshace los decide una persona/);
});

test('T12 Pagina_SinRepoModoRotoYSeccionIlegible @story-9.16 @ac-12 — el estado de Configuración, el roto con su motivo, la sección ilegible con los de fábrica', async () => {
  // sin repo del equipo, y todavía bajándolo: el estado con las palabras de Configuración, nunca un 500
  await conSitio({}, async ({ h, entrar }) => {
    const p = await h.pedir(PAGE().BASE, { cookie: await entrar(LEAD) });
    assert.strictEqual(p.status, 200);
    assert.ok(p.texto.includes(esc(T('editorModos.sinPerfil', { motivo: T('config.faltaPerfil', { archivo: 'team-repos.json' }) }))), 'sin repo del equipo');
    assert.strictEqual(tarjetas(p.texto).length, 11, 'y los de fábrica dibujados');
  });
  await conSitio({ estado: { dir: null, estado: 'pendiente' } }, async ({ h, entrar }) => {
    const p = await h.pedir(PAGE().BASE, { cookie: await entrar(LEAD) });
    assert.strictEqual(p.status, 200);
    assert.ok(p.texto.includes(esc(T('editorModos.sinPerfil', { motivo: T('config.perfilBajando') }))), 'bajándolo');
  });
  // un modo roto: listado con su motivo y que se arregla a mano; los demás, bien
  const roto = modelo(perfil({ modos: { ...MODOS, roto: { version: 1, id: 'roto', name: 'Roto', story: 'quizas' } } })).modos;
  assert.strictEqual(roto.broken.length, 1);
  const hr = PAGE().renderPage(roto, { idioma: 'es', live: true });
  assert.ok(hr.includes(esc(T('editorModos.roto', { modo: 'roto', motivo: roto.broken[0].reason }))), 'el roto con su motivo');
  assert.match(T('editorModos.roto'), /Se arregla a mano en el repo del equipo/);
  assert.ok(hr.includes('data-modo="revision-liviana"'), 'los demás, bien');
  // un problema de modo roto con otra forma de texto no se pierde: se dice tal cual
  const otraForma = { ...roto, broken: [], problems: [...roto.problems.filter((p) => !p.startsWith('modo «roto»')), 'modo «roto» no se usa'] };
  assert.ok(PAGE().renderPage(otraForma, { idioma: 'es', live: true }).includes(esc('modo «roto» no se usa')), 'el problema sin leer, tal cual');
  assert.ok(!hr.includes(esc(roto.problems.find((p) => p.startsWith('modo «roto»')))), 'el leído no se repite crudo');
  // la sección entera ilegible: los cuatro de fábrica con el motivo arriba, sin «Editar»
  const lista = modelo(perfil({ modos: [] })).modos;
  assert.deepStrictEqual(lista.list.map((x) => x.key), ['new-feature', 'improvement', 'small-change', 'urgent']);
  const hl = PAGE().renderPage(lista, { idioma: 'es', live: true });
  const problema = lista.problems.find((p) => /work_modes/.test(p));
  assert.ok(problema, `el motivo de la sección: ${lista.problems.join(' · ')}`);
  assert.ok(hl.indexOf(esc(problema)) > 0 && hl.indexOf(esc(problema)) < hl.indexOf('id="wm-vista"'), 'arriba del dibujo');
  assert.doesNotMatch(hl, /Editar|<button|<input/, 'sin «Editar»');
  // un modo o un paso que no existen: el primero, sin ficha; un nombre con «</script>» no corta el bloque de datos
  const raro = PAGE().renderPage(modelo(perfil()).modos, { idioma: 'es', live: true, modo: 'no-existe', paso: 'tampoco' });
  assert.match(raro, /data-modo="revision-liviana" aria-current="page"/, 'cae al primero');
  assert.ok(!raro.includes('id="wm-ficha"'), 'sin ficha');
  const cortante = modelo(perfil({ modos: { ...MODOS, 'revision-liviana': { ...LIVIANO, name: 'Liviano </script><b>x' } } })).modos;
  const hc = PAGE().renderPage(cortante, { idioma: 'es', live: true });
  const bloque = /<script type="application\/json" id="wm-datos">([\s\S]*?)<\/script>/.exec(hc)[1];
  assert.ok(!bloque.includes('<'), 'el bloque de datos no trae «<»');
  assert.strictEqual(JSON.parse(bloque).modos[0].name, 'Liviano </script><b>x', 'y el nombre llega entero al navegador');
  assert.ok(!hc.includes('<b>x'), 'el nombre, escapado en la página');
});

test('ModosPagina_FallaAlArmar_NuncaUn500 @story-9.16 @ac-12 — si el lector falla, la página dice el motivo y lo anota', async () => {
  const hiw = HIW();
  const armar = hiw.buildModel;
  hiw.buildModel = () => { throw new Error('el lector se cayó\nsegundo renglón'); };
  try {
    await conSitio({ perfilDir: perfil({ repo: true }) }, async ({ h, entrar, anotado }) => {
      const p = await h.pedir(PAGE().BASE, { cookie: await entrar(LEAD) });
      assert.strictEqual(p.status, 200);
      assert.ok(p.texto.includes(esc(T('comoTrabaja.noSePudo', { motivo: 'el lector se cayó' }))), 'el motivo, su primer renglón');
      assert.ok(anotado.some((l) => /modos de trabajo: la página no se pudo armar \(el lector se cayó\)/.test(l)), 'y queda anotado');
    });
  } finally { hiw.buildModel = armar; }
});

test('Ficha_SinHistoriaYParadaSumada @story-9.16 @ac-8 @ac-9 — la casilla que pide historia; «Aprobar el plan» que suma una regla', () => {
  const { modos } = modelo(null);
  const t = (k, v) => (TX().TEXTOS[k] ? TX().t('es', k, v) : k);
  const v = { ...modos.list.map(PAGE().vistaDe).find((x) => x.key === 'small-change') };
  v.rises = [...v.rises, { name: 'Declarada por la historia', adds: ['human-plan'] }];
  v.steps = v.steps.map((s) => (s.id === 'reviewers' ? { ...s, checks: [{ id: 'x', name: 'mira la historia', state: 'no-aplica' }] } : s));
  const o = (open) => ({ t, open, loops: PAGE().VUELTAS, base: PAGE().BASE, editable: false });
  const parada = tarjetas(PAGE().drawMode(v, o(null))).find((x) => x.paso === 'approve-plan');
  assert.match(parada.clase, /\bapagada sumada\b/, 'apagada y punteada');
  assert.ok(parada.html.includes(esc(T('editorModos.aVecesDelicado'))), '«a veces, si toca algo delicado»');
  assert.ok(sinMarcas(PAGE().drawMode(v, o('approve-plan'))).includes(T('editorModos.aVeces', { regla: 'Declarada por la historia' })), 'la ficha nombra la regla');
  assert.ok(sinMarcas(PAGE().drawMode(v, o('reviewers'))).includes(`mira la historia · ${T('editorModos.sinHistoria')}`), 'la casilla dice que no aplica sin historia');
});

// ════════════════════════════════════════ una pieza, dos usos ════════════════════════════════════════

test('T27 Dibujo_UnaPiezaDosUsosYTextos @story-9.16 @ac-29 @ac-30 — la misma función en el servidor y en el navegador; sin campos; los dos idiomas', () => {
  const { modos } = modelo(perfil());
  // la función como viaja al navegador, corrida aparte, dibuja lo mismo que la del servidor
  const ctx = vm.createContext({});
  vm.runInContext(`var drawMode = ${PAGE().drawMode.toString()};`, ctx);
  for (const idioma of ['es', 'en']) {
    const t = (k, v) => (TX().TEXTOS[k] ? TX().t(idioma, k, v) : k);
    for (const m of modos.list.map(PAGE().vistaDe)) {
      for (const open of [null, 'plan', 'approve-plan', 'reviewers']) {
        const o = { t, open, loops: PAGE().VUELTAS, base: PAGE().BASE, editable: false };
        const aca = PAGE().drawMode(m, o);
        assert.strictEqual(ctx.drawMode(JSON.parse(JSON.stringify(m)), o), aca, `${idioma}/${m.key}/${open}: el mismo dibujo`);
        assert.doesNotMatch(aca, /<input|<select|<textarea|<button|contenteditable/, `${idioma}/${m.key}/${open}: ningún campo ni botón de cambio`);
        assert.doesNotMatch(aca, /https?:\/\//, `${idioma}/${m.key}/${open}: ninguna dirección de afuera`);
      }
    }
  }
  // el guion trae la misma función y los textos de su idioma
  for (const idioma of ['es', 'en']) {
    const g = PAGE().guion(idioma);
    assert.ok(g.includes(`var drawMode = ${PAGE().drawMode.toString()};`), `${idioma}: la misma función`);
    assert.doesNotMatch(g, /https?:\/\//, `${idioma}: ninguna dirección de afuera`);
    assert.doesNotThrow(() => new vm.Script(g), `${idioma}: el guion se compila`);
  }
  // cada texto de la página, en los dos idiomas, sin castellano en el inglés
  const claves = Object.keys(TX().TEXTOS).filter((k) => k.startsWith('editorModos.') || k === 'paso.plan-review' || k === 'paso.plan-review.objetivo');
  assert.ok(claves.length > 40);
  for (const k of claves) {
    assert.ok(TX().TEXTOS[k].es && TX().TEXTOS[k].en, `${k} en los dos idiomas`);
    assert.deepStrictEqual(enCastellano([TX().TEXTOS[k].en.replace(/\{[A-Za-z]+\}/g, '')]), [], `${k}: sin castellano en el inglés`);
  }
  // la página en inglés no deja una clave sin traducir
  const en = PAGE().renderPage(modos, { idioma: 'en', live: true, modo: 'improvement', paso: 'approve-plan' });
  assert.doesNotMatch(en, /editorModos\.|paso\.[a-z-]+/, 'ninguna clave a la vista');
});
