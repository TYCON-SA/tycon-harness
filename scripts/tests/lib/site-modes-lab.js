'use strict';
/*
 * site-modes-lab.js — lo que comparten las pruebas de la página «Modos de trabajo» del sitio: un team-repos.json de juguete
 * leído como lo lee «Editar», el sitio con Configuración sobre un repo del equipo servido por HTTP, y el guion de la página
 * corriendo con un documento de mentira. El repo, la plataforma y el inicio de sesión son de esta máquina. Nombres
 * inventados.
 */
const test = require('node:test');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
const PAGE = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'work-modes-page.js'));
const CONFIG = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'config.js'));
const TX = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
const H = require('./site-harness.js');
const { arrancarEmisor } = require('./fake-oidc.js');
const { crearRepoHttp } = require('./git-http-repo.js');
const { arrancarGithubFalso } = require('./fake-github-api.js');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const copy = (v) => JSON.parse(JSON.stringify(v));
const T = (k, v, lang = 'es') => TX.t(lang, k, v);
const words = (lang) => (k, v) => (TX.TEXTOS[k] ? TX.t(lang, k, v) : k);
const LEAD = 'lead@acme.example';
const DEV = 'dev.a@acme.example';
const GH = (repo) => ({ platform: 'github', org: 'acme', repo });
const BASE = { version: 1, public: GH('harness'), profile: GH('profile'), operations: GH('ops') };
const docOf = (section, more = {}) => ({ ...BASE, ...more, ...(section === undefined ? {} : { work_modes: section }) });

/** Los modos dibujados de un team-repos.json, como los da «Editar». */
function screenOf(section, more) {
  const doc = docOf(section, more);
  const dir = tmp('mode-changes-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), ORG.formatJson(doc));
  const data = PAGE.editData({ profileDir: dir, doc });
  return { ...data, doc, mode: (id) => data.modos.find((m) => m.key === id) };
}
const stepOf = (m, id) => m.steps.find((s) => s.id === id);

/** El dibujo en edición de un modo, con el paso `open` abierto. */
const drawn = (screen, m, open = null, more = {}, lang = 'es') => PAGE.drawMode(m, { t: words(lang), open, loops: PAGE.VUELTAS, base: PAGE.BASE, editable: true, fields: PAGE.SHIPPED.drawFields, whole: PAGE.SHIPPED.drawWhole,
  list: screen.modos, levels: screen.levels, efforts: screen.efforts, cap: screen.cap, actions: screen.actions, lastReviewers: false, ...more });

const WRITE = `w-${crypto.randomBytes(6).toString('hex')}`;
const HEADER = `Basic ${Buffer.from(`x-access-token:${WRITE}`).toString('base64')}`;

/** El sitio con la página y Configuración sobre un repo del equipo servido por HTTP y una API de GitHub de mentira. */
async function withSite({ section, live = true, layer = '>= 2026.12.28.1', repos = true, demo = false }, fn) {
  let repo; let api; let issuer; let site;
  try {
    const root = tmp('mode-changes-site-');
    repo = await crearRepoHttp({ raiz: root, nombre: 'perfil.git', cabecera: HEADER, archivos: { ...(repos ? { 'team-repos.json': docOf(section) } : {}), 'team-layer.json': { requires: { harness: layer } } } });
    const dir = path.join(root, 'clon');
    // asíncrono: el repo vive en este proceso, y un git sincrónico lo dejaría sin contestar
    await require('util').promisify(execFile)('git', ['-c', `http.extraheader=Authorization: ${HEADER}`, 'clone', '-q', '--depth', '1', '--branch', 'main', repo.url, dir], { env: require(path.join(ROOT, 'scripts', 'site', 'sources.js')).entornoDeGit() });
    api = await arrancarGithubFalso({ owner: 'acme', repo: 'perfil' });
    api.st.reglas = [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }];
    issuer = await arrancarEmisor();
    const env = H.envBase({ SITE_OIDC_ISSUER: issuer.issuer, SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: 't', SITE_PROFILE_WRITE_TOKEN: WRITE });
    const cfg = require(path.join(H.SITE, 'server.js')).validarConfiguracion(env).cfg;
    const sources = H.fuentesFijas({ config: { version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, people: { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } } });
    sources.clones = () => ({ operaciones: null, perfil: { dir } });
    const remotos = { perfil: { platform: 'github', org: 'acme', repo: 'perfil', web: 'https://github.example/acme/perfil' } };
    const routes = [...CONFIG.crearRutas({ cfg, fuentes: sources, remotos, urlBase: { github: api.base }, liveModes: live, demo }), ...PAGE.crearRutas({ cfg, fuentes: sources, live })];
    site = await H.arrancarSitio({ env, fuentes: sources, rutasExtra: routes });
    const enter = async (email) => (await H.ingresar(site, issuer, { sub: `s-${email}`, email, email_verified: true })).sesion;
    const lead = await enter(LEAD);
    const page = (await site.pedir(PAGE.BASE, { cookie: lead })).texto;
    const token = (/<meta name="site-token" content="([^"]+)">/.exec(page) || [])[1];
    const post = (where, body, { cookie = lead, headers = {} } = {}) => site.pedir(`/api/config${where}`, { method: 'POST', cookie, body: JSON.stringify(body), headers: { origin: 'http://127.0.0.1', 'content-type': 'application/json', 'x-site-token': token || '', ...headers } });
    const read = async () => (await site.pedir('/api/config', { cookie: lead })).json;
    const modes = async () => (await read()).secciones.find((s) => s.id === 'modos');
    await fn({ site, repo, api, enter, lead, page, post, read, modes });
  } finally { await Promise.allSettled([site, issuer, api, repo].filter(Boolean).map((s) => s.cerrar())); }
}

/** Corre el guion con un documento de mentira: los elementos por id, los clicks y lo que contesta Configuración. */
function browser({ screen, answers, lang = 'es', mode = 'improvement' }) {
  const element = (extra = {}) => {
    const attrs = {};
    return { id: '', textContent: '', innerHTML: '', hidden: false, disabled: false, className: '', href: '', children: [], focused: 0, focus() { this.focused += 1; }, appendChild(x) { this.children.push(x); },
      querySelector: () => null, querySelectorAll: () => [],
      getAttribute(k) { return k === 'disabled' ? (this.disabled ? '' : null) : k in attrs ? attrs[k] : null; },
      setAttribute(k, v) { if (k === 'disabled') this.disabled = true; else attrs[k] = v; },
      removeAttribute(k) { if (k === 'disabled') this.disabled = false; else delete attrs[k]; }, ...extra };
  };
  const ids = Object.fromEntries(['wm-bar', 'wm-status', 'wm-said', 'wm-actions', 'wm-review', 'wm-discard', 'wm-stop', 'wm-edit', 'wm-modo-titulo', 'wm-archived', 'wm-new-why', 'wm-new-name'].map((id) => [id, element({ id })]));
  const focus = [];
  const view = element({ querySelector: (sel) => element({ focus: () => focus.push(sel) }) });
  ids['wm-vista'] = view;
  ids['wm-datos'] = element({ textContent: JSON.stringify({ modos: screen.modos, elegido: mode, abierto: null }) });
  const nav = element(); const editBox = element({ hidden: true }); const listeners = {};
  // lo que la página apaga mientras espera al sitio, por selector
  const frozen = [];
  const root = element({ getAttribute: () => PAGE.BASE, querySelectorAll: (sel) => sel.split(', ').map((s) => { const x = element({ sel: s }); frozen.push(x); return x; }), addEventListener: (type, fn) => { listeners[type] = fn; }, querySelector: (sel) => (sel === '.wm-modos' ? nav : sel === '.wm-edit' ? editBox : element({ focus: () => focus.push(sel) })) });
  const requests = [];
  const document = { querySelector: (sel) => (sel === '.wm' ? root : sel.startsWith('meta') ? { getAttribute: () => 'tok' } : null), getElementById: (id) => ids[id] || null, addEventListener: (type, fn) => { listeners[type] = fn; }, createElement: () => element(), createTextNode: (x) => x };
  const fetch = async (url, o) => {
    requests.push({ url, body: o.body && JSON.parse(o.body), headers: o.headers });
    const a = answers.shift();
    if (a === 'lost') throw new Error('sin red');
    if (a.status) return { status: a.status, json: async () => { throw new Error('no es JSON'); } };
    return { status: 200, json: async () => copy(typeof a === 'function' ? a(requests[requests.length - 1]) : a) };
  };
  const window = { document, history: { replaceState() {} }, addEventListener: (type, fn) => { listeners[type] = fn; } };
  vm.runInNewContext(PAGE.guion(lang), { window, fetch, crypto: { getRandomValues: (b) => b.fill(7) }, Uint8Array, Promise, JSON, console, setTimeout, clearTimeout });
  const wait = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };
  const node = (attrs, more = {}) => ({ id: attrs.id || '', getAttribute: (k) => (k in attrs ? attrs[k] : null), hasAttribute: (k) => k in attrs, ...more });
  // un botón de la página, o uno del dibujo con sus atributos
  const button = (attrs) => { if (ids[attrs.id]) return ids[attrs.id]; const x = element({ id: attrs.id || '' }); for (const [k, v] of Object.entries(attrs)) x.setAttribute(k, v); return x; };
  const click = async (tag, attrs) => { const x = tag === 'button' ? button(attrs) : node(attrs); listeners.click({ target: { closest: (t) => (t === tag ? x : null) }, preventDefault() {} }); await wait(); };
  return { ids, view, nav, editBox, requests, focus, listeners, frozen, press: (attrs) => click('button', attrs), open: (attrs) => click('a', attrs),
    toggle: (id, on) => click('button', { 'data-switch': id, 'aria-checked': String(on) }),
    submit: async () => { listeners.submit({ target: node({ id: 'wm-new-form' }), preventDefault() {} }); await wait(); },
    change: async (attrs, more) => { listeners.change({ target: node(attrs, more) }); await wait(); }, type: async (attrs, value) => { listeners.input({ target: node(attrs, { value }) }); await wait(); } };
}
const answerOf = (screen, more = {}) => ({ ok: true, secciones: [{ id: 'modos', archivo: 'team-repos.json', estado: 'cargado', soloLectura: false, problems: [], texto: ORG.formatJson(screen.doc), oid: 'b'.repeat(40), extras: { modos: screen.modos, rulesForAll: screen.rulesForAll, levels: screen.levels, efforts: screen.efforts, cap: screen.cap, actions: screen.actions } }],
  proponer: { perfil: { habilitado: true, porArchivo: { 'team-repos.json': { habilitado: true, aplicaSolo: false } } } }, ...more });

module.exports = { ROOT, BASE, LEAD, DEV, T, words, copy, tmp, docOf, screenOf, stepOf, drawn, withSite, browser, answerOf };
