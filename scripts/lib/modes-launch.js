'use strict';
/**
 * modes-launch.js — desde qué día deciden los modos de trabajo en cada repo, y el aviso que lo anuncia.
 *
 * Hay dos grupos: los repos del arnés (harness-repo.js) y todos los demás, los productos; un repo que no se reconoce va
 * con los productos. Cada grupo se prende con su fecha. `null` es apagado. Cambiar una fecha es cambiar su renglón acá:
 * ninguna variable ni opción la cambia. Las pruebas la fijan en `module.exports`.
 *
 * Los productos tienen dos fechas a propósito. La prevista sólo alimenta el aviso: aunque pase, no prende nada. La que
 * prende se pone, igual a la prevista, cuando ya se cumplió lo que hace falta. `problems` frena la que no cumple esto.
 *
 * El día empieza a las 00:00 de la hora universal, como en el portón de la CI: el aviso dice la hora de la máquina.
 *
 *   phase(repo, hoy)   'antes' | 'aviso' | 'salida' (`hoy`: AAAA-MM-DD; sin él, el día de ahora)
 *   live(repo, hoy)    sólo en 'salida'
 *   dateOf(repo)       la fecha de su grupo, o null
 *   anyLive(hoy)       ¿ya se prendió algún grupo? Para lo que no sabe en qué repo está
 *   cloud()            { on, problem }: ¿los prende la nube de Claude? Con algo mal escrito, `problem` dice qué
 *   notice(repo, ahora, { activeModes })   { key, text } o null
 *   problems(fechas)   lo que está mal en las tres fechas, un renglón por cosa
 *
 * Los trabajos abiertos sin modo, que se miran antes de poner una fecha, los lista runs-without-mode.js.
 */
const fs = require('fs');
const path = require('path');

// desde este día los modos deciden en los repos del arnés
const MODES_FROM_HARNESS = '2026-12-30';
// desde este día los modos deciden en los productos: se pone sólo con las condiciones cumplidas
const MODES_FROM_PRODUCTS = '2027-01-05';
// el día previsto para los productos: sólo lo dice el aviso, no prende nada
const MODES_PLANNED_PRODUCTS = '2027-01-05';

const DAY = 86400000;
const NOTICE_DAYS = 3; // los de aviso antes de prender los productos, y los que el aviso sigue después de cada fecha
const GUIDE = 'guides/work-modes.md';
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOf = (date) => Date.parse(`${date}T00:00:00Z`);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && Number.isFinite(startOf(d)) && utcDay(startOf(d)) === d;
const plus = (date, days) => utcDay(startOf(date) + days * DAY);
// una fecha que no se lee cuenta como pasada: nunca apaga en silencio
const reached = (from, today) => from != null && (!isDate(from) || today >= from);
// el grupo sale del `origin` del repo: las variables que en otros controles cambian qué repos son del arnés, acá no cuentan
function isHarness(repo) {
  if (!repo) return false;
  const HR = require('./harness-repo.js');
  return HR.esRepoDelArnes(repo, { env: { ...process.env, [HR.ENV_IDENTIDADES]: '', TYCON_SKILLS_DIR: '', TYCON_HOME: undefined } });
}
/**
 * Además de la fecha, la nube de Claude prende los productos con las dos cosas a la vez: la sesión corre ahí
 * (`CLAUDE_CODE_REMOTE`) y el `team-repos.json` de esta instalación trae `modes_in_cloud: true`. En una máquina no se lee
 * el archivo. Con el archivo mal escrito siguen apagados.
 */
function cloud() {
  const file = module.exports.TEAM_REPOS;
  if (process.env.CLAUDE_CODE_REMOTE !== 'true' || !fs.existsSync(file)) return { on: false, problem: null };
  const r = require('./team-repos.js').load(file);
  const bad = r.problems.concat((r.sectionProblems || {}).modes_in_cloud || [])[0];
  return { on: !bad && r.data.modes_in_cloud === true, problem: bad ? [bad.path, bad.message].filter(Boolean).join(': ').replace(/\s+/g, ' ').slice(0, 200) : null };
}
/** La fecha del grupo de `repo`, o null. */
const dateOf = (repo) => module.exports[isHarness(repo) ? 'MODES_FROM_HARNESS' : 'MODES_FROM_PRODUCTS'];

function phase(repo, today = utcDay(Date.now())) {
  const { MODES_FROM_HARNESS: harness, MODES_FROM_PRODUCTS: products } = module.exports;
  const inCloud = cloud().on;
  if (harness == null && products == null && !inCloud) return 'antes';
  const own = isHarness(repo);
  const from = own ? harness : products;
  if (reached(from, today) || (inCloud && !own)) return 'salida';
  return from != null && !own && today >= plus(from, -NOTICE_DAYS) ? 'aviso' : 'antes';
}
const live = (repo, today) => phase(repo, today) === 'salida';
function anyLive(today = utcDay(Date.now())) {
  return reached(module.exports.MODES_FROM_HARNESS, today) || reached(module.exports.MODES_FROM_PRODUCTS, today) || cloud().on;
}

/** «martes 5/1», el día en que se nota. */
const dayOf = (date) => { const d = new Date(startOf(date)); return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`; };
/** «Empieza la noche anterior, el lunes 4/1 a las 21:00.»: cuándo empieza ese día en esta máquina. */
function startHere(date, verb) {
  const start = new Date(startOf(date));
  const eve = start.getDate() === start.getUTCDate() ? '' : `${start.getHours() >= 19 ? 'la noche' : 'el día'} anterior, `;
  const hour = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
  return `${verb} ${eve}el ${WEEKDAYS[start.getDay()]} ${start.getDate()}/${start.getMonth() + 1} a las ${hour}.`;
}

/**
 * El aviso de una sesión en `repo`, o null. En el arnés sale desde su fecha; en los productos, desde que se prende el
 * arnés, con la prevista hasta que haya una confirmada. Los dos, hasta tres días después. `key` cambia con la fecha: una
 * nueva es otro aviso. `activeModes` cuenta los modos que se pueden elegir: los lee quien llama.
 */
function notice(repo, now = Date.now(), { activeModes = () => 2 } = {}) {
  const today = utcDay(now);
  const { MODES_FROM_HARNESS: harness, MODES_FROM_PRODUCTS: products, MODES_PLANNED_PRODUCTS: planned } = module.exports;
  if (!repo || !anyLive(today)) return null;
  const own = isHarness(repo);
  // en la nube ya se eligen: el aviso de la fecha diría que todavía no
  if (!own && cloud().on) return null;
  const date = own ? harness : products || planned;
  if (!isDate(date) || today > plus(date, NOTICE_DAYS)) return null;
  // con un solo modo activo no hay nada que elegir
  if (activeModes() < 2) return null;
  const confirmed = own || products != null;
  const passed = today >= date;
  const lines = [];
  if (passed && !confirmed) {
    lines.push(`Modos de trabajo: en los productos iban a empezar el ${dayOf(date)} y la fecha se corrió. Por ahora no cambia nada. La fecha nueva te llega por acá.`);
  } else {
    lines.push(`Modos de trabajo: desde el ${dayOf(date)}, al empezar un trabajo en ${own ? 'el arnés' : 'un producto'} ${passed ? 'elegís' : 'vas a elegir'} en qué modo lo hacés. Es un click y seguís. ${startHere(date, passed ? 'Empezó' : 'Empieza')}`);
    if (!confirmed) lines.push('Es una fecha prevista y se puede correr: si cambia, te llega otro aviso. Hasta ese día no cambia nada.');
    if (fs.existsSync(path.join(__dirname, '..', '..', GUIDE))) lines.push(`Qué trae cada modo: ${require('../../skills/tycon-pipeline/scripts/lib/path-shape.js').slashPath(require('../setup/harness/tycon-home.js').placePath('~'))}/${GUIDE}`);
  }
  return { key: `modes-launch/${passed ? 'desde' : 'antes'}${confirmed ? '' : '-prevista'}/${date}`, text: lines.join('\n') };
}

function problems(dates) {
  const { MODES_FROM_HARNESS: harness, MODES_FROM_PRODUCTS: products, MODES_PLANNED_PRODUCTS: planned } = dates;
  const out = Object.entries(dates).filter(([, d]) => d != null && !isDate(d)).map(([name, d]) => `${name}: «${d}» no es una fecha AAAA-MM-DD`);
  if (out.length) return out;
  if (products != null && products !== planned) out.push('MODES_FROM_PRODUCTS tiene que ser la misma fecha que MODES_PLANNED_PRODUCTS, la que se anunció');
  if (products != null && harness == null) out.push('MODES_FROM_PRODUCTS necesita MODES_FROM_HARNESS: los productos van después del arnés');
  if (harness != null && planned != null && planned < plus(harness, NOTICE_DAYS)) out.push(`MODES_PLANNED_PRODUCTS deja menos de ${NOTICE_DAYS} días de aviso desde MODES_FROM_HARNESS`);
  return out;
}

// `TEAM_REPOS`: el perfil del equipo en esta instalación; las pruebas ponen el suyo
module.exports = { MODES_FROM_HARNESS, MODES_FROM_PRODUCTS, MODES_PLANNED_PRODUCTS, TEAM_REPOS: path.join(__dirname, '..', '..', 'team-repos.json'), cloud, phase, live, dateOf, anyLive, notice, problems };

// llamado como programa no hace nada: lo dice, para que su silencio no se lea como «no hay trabajos abiertos»
if (require.main === module) {
  process.stderr.write('la lista de los trabajos abiertos sin modo: node scripts/lib/runs-without-mode.js\n');
  process.exitCode = 2;
}
