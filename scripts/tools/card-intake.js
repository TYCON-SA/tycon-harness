#!/usr/bin/env node
'use strict';
// card-intake.js — arrancar desde la tarjeta: las tarjetas con la etiqueta que declara el repo de historias dejan su
// archivo de entrada, y con él tycon-create-story arma la historia por sus pasos de siempre.
//
// POR QUÉ EXISTE. El trabajo va de la historia a la tarjeta, nunca al revés: quien escribe los pedidos (producto, un
// cliente) no puede iniciar nada sin pasar por quien desarrolla. Con una etiqueta en la tarjeta, la coordinadora ve que
// hay un borrador para armar. Nada se implementa solo: la historia nace en draft y la persona decide.
//
// QUÉ HACE `scan --stories <carpeta>`:
//   · lee la etiqueta de `intake_tag` en `.tycon/work-items.yaml` del repo de historias. Sin la clave no llama a la
//     plataforma y dice cómo declararla: nadie recibe tarjetas por accidente;
//   · busca las tarjetas con esa etiqueta (`work-item.find`) y lee cada una (`work-item.read`);
//   · deja afuera las cerradas y las que ya tienen historia (`work_item:` en una historia del repo);
//   · por cada nueva escribe su archivo de entrada en la carpeta del estado (`card-intake/`), con el id, el título, la
//     descripción y el enlace tal como vienen. Una tarjeta ya propuesta no se repite. No escribe nada en el repo de
//     historias;
//   · una entrada sin título ni texto (los dos en null) es de una versión que no los leía: se completa, una vez. Una con
//     cualquiera de los dos no se toca, tampoco si están vacíos porque la tarjeta no los tiene.
// El título y el texto de la tarjeta son de afuera (puede escribirlos un cliente): quedan enteros en el archivo, como
// dato. De lo que se imprime, el título va en un renglón y hasta 120 letras, y el texto no va.
// Una lectura que falla es «no medido»: lo dice, sale 2 y no escribe nada. Nunca «no hay tarjetas». Una tarjeta que la
// plataforma devolvió sin su título o sin su texto (`faltan`) tampoco se midió: un borrador vacío no dice qué se pide.
//
// USO: node card-intake.js scan --stories <carpeta> [--json]
//   --json: { ok, tag, nuevas: [{ id, titulo, archivo }], completadas: [{ id, titulo, archivo }], vinculadas: [id],
//   cerradas: [id] } (y `detail` si ok es false)
// Códigos: 0 se miró todo · 1 mal llamado · 2 no se pudo medir.
// Casos: scripts/tests/card-intake.test.js.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const WORK_ITEMS = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'work-items-config.js'));
const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const { enUnRenglon } = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js'));

const SKIP_DIRS = new Set(['.git', 'node_modules']);
const LINK = /^(?:work_item|ado_work_item):[ \t]*["']?([^"'\s#]+)["']?/m;

/** Los ids de tarjeta que ya tienen historia: el `work_item` (o el nombre viejo) del frontmatter de cada .md. */
function linkedIds(dir) {
  const out = new Set();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(d, e.name)); continue; }
      if (!e.isFile() || !/\.md$/i.test(e.name)) continue;
      const text = fs.readFileSync(path.join(d, e.name), 'utf8');
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
      const m = fm && LINK.exec(fm[1]);
      if (m && !/^(tbd|null|~)$/i.test(m[1])) out.add(m[1]);
    }
  };
  walk(dir);
  return out;
}

/** La carpeta de las entradas de este repo de historias, dentro de la carpeta del estado. */
function intakeDir(stories, env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const key = `${path.basename(stories).replace(/[^\w.-]/g, '_')}-${crypto.createHash('sha256').update(stories).digest('hex').slice(0, 10)}`;
  return path.join(TH.stateDir(home), 'card-intake', key);
}

const notMeasured = (tag, detail) => ({ ok: false, tag, detail, nuevas: [], completadas: [], vinculadas: [], cerradas: [] });

/** La entrada que ya está escrita: null si no hay, y `{ vacia }` con si le faltan el título y el texto. Una ilegible no está vacía. */
function written(archivo) {
  let texto;
  try { texto = fs.readFileSync(archivo, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return null; throw e; }
  let entrada = null;
  try { entrada = JSON.parse(texto); } catch { /* rota: se deja como está */ }
  const vacia = Boolean(entrada) && typeof entrada === 'object' && entrada.titulo === null && entrada.descripcion === null;
  return { vacia, propuesta: vacia ? entrada.propuesta : null };
}

async function scan(stories, env = process.env) {
  const leido = WORK_ITEMS.read(stories);
  if (leido.problem) return notMeasured(null, `no se pudo leer la configuración de las tarjetas: ${leido.problem}`);
  const raw = leido.config && leido.config.intake_tag;
  const tag = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  if (!tag) {
    return { ok: true, tag: null, nuevas: [], completadas: [], vinculadas: [], cerradas: [],
      note: 'sin etiqueta declarada: para arrancar historias desde las tarjetas, declarala en .tycon/work-items.yaml del repo de historias (intake_tag: "<etiqueta>")' };
  }
  const platform = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const opts = { env };
  const found = await platform.run('work-item.find', { tag, repoDir: stories }, opts);
  if (!found.ok) return notMeasured(tag, `no se pudo medir la búsqueda de tarjetas con la etiqueta (${found.reason}): ${found.detail}`);
  const ids = Array.isArray(found.value && found.value.ids) ? found.value.ids.map(String) : null;
  if (!ids) return notMeasured(tag, 'no se pudo medir la búsqueda de tarjetas: la plataforma no devolvió la lista');
  const linked = linkedIds(stories);
  const cards = [];
  for (const id of ids) {
    if (linked.has(id)) { cards.push({ id, linked: true }); continue; }
    const r = await platform.run('work-item.read', { id, repoDir: stories }, opts);
    if (!r.ok) return notMeasured(tag, `no se pudo medir la tarjeta ${id} (${r.reason}): ${r.detail}`);
    cards.push({ id, value: r.value || {} });
  }
  const dir = intakeDir(stories, env);
  const out = { ok: true, tag, nuevas: [], completadas: [], vinculadas: [], cerradas: [] };
  const pendientes = [];
  for (const c of cards) {
    if (c.linked) { out.vinculadas.push(c.id); continue; }
    if (c.value.cerrado === true) { out.cerradas.push(c.id); continue; }
    const archivo = path.join(dir, `${c.id.replace(/[^\w.-]/g, '_')}.json`);
    const antes = written(archivo);
    if (antes && !antes.vacia) continue;
    // sin el título o el texto no se sabe qué pide: se dice antes de escribir ninguna
    const faltan = ['titulo', 'descripcion'].filter((k) => typeof c.value[k] !== 'string');
    if (faltan.length) return notMeasured(tag, `no se pudo medir la tarjeta ${c.id}: la plataforma no devolvió ${faltan.map((k) => (k === 'titulo' ? 'su título (titulo)' : 'su texto (descripcion)')).join(' ni ')}`);
    pendientes.push({ c, archivo, antes });
  }
  for (const { c, archivo, antes } of pendientes) {
    const { titulo, descripcion, enlace, estado } = c.value;
    const entrada = { id: c.id, titulo, descripcion, enlace: enlace == null ? null : String(enlace), estado: estado == null ? null : String(estado),
      etiqueta: tag, historias: stories, propuesta: (antes && antes.propuesta) || new Date().toISOString() };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(archivo, `${JSON.stringify(entrada, null, 2)}\n`);
    (antes ? out.completadas : out.nuevas).push({ id: c.id, titulo: enUnRenglon(titulo), archivo });
  }
  return out;
}

function lines(r) {
  if (!r.ok) return [`card-intake: ${r.detail}. No se escribió nada.`];
  if (!r.tag) return [`card-intake: ${r.note}.`];
  const nombrada = (n) => `tarjeta ${n.id} «${n.titulo || 'sin título'}»`;
  const L = [...r.nuevas.map((n) => `${nombrada(n)}: hay borrador para armar la historia con tycon-create-story (entrada: ${n.archivo})`),
    ...r.completadas.map((n) => `${nombrada(n)}: su borrador estaba sin título ni texto, y quedó completo (entrada: ${n.archivo})`)];
  if (!L.length) L.push(`card-intake: ninguna tarjeta nueva con la etiqueta «${r.tag}».`);
  return L;
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const k = rest.indexOf('--stories');
  const stories = k >= 0 ? rest[k + 1] : null;
  if (cmd !== 'scan' || !stories) {
    process.stderr.write('uso: card-intake.js scan --stories <carpeta del repo de historias> [--json]\n');
    return 1;
  }
  const dir = path.resolve(stories);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    process.stderr.write(`card-intake: no encuentro la carpeta ${dir}\n`);
    return 1;
  }
  let r;
  try { r = await scan(dir); } catch (e) { r = notMeasured(null, `falló por dentro (${(e && (e.code || e.message)) || 'error'})`); }
  if (rest.includes('--json')) process.stdout.write(`${JSON.stringify(r)}\n`);
  else process.stdout.write(`${lines(r).join('\n')}\n`);
  return r.ok ? 0 : 2;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });

module.exports = { scan, linkedIds };
