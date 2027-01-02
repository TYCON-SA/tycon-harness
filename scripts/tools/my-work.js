#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * my-work.js — lo tuyo desde la terminal: en qué va cada tarjeta que tenés asignada, anotar en qué va la que estás haciendo,
 * pedir una para la próxima sesión y soltarla. Lo guarda el sitio de la organización, así se ve en todas tus máquinas.
 *
 *   node my-work.js mine    [--json]
 *   node my-work.js ask     --platform <herramienta> [--project <proyecto>] --id <número> [--json]
 *   node my-work.js step    --platform … --id … --turn <n> [--step read|plan|build|review|deliver] [--waiting]
 *                           [--branch <rama>] [--text-hash <huella>] [--json]
 *   node my-work.js release --platform … --id … --turn <n> [--branch <rama>] [--json]
 *
 * `--waiting`: la tarea espera a la persona. Va cada vez: un paso sin `--waiting` dice que ya no espera.
 * `--project`: hace falta si los números son de cada repo (`dueño/repo`).
 * `release --branch`: anota la rama y después suelta. Si no la pudo anotar, no suelta: la rama se perdería.
 * La máquina le habla al sitio con su llave aprobada, la de la oficina. No guarda nada acá ni deja nada en una cola.
 *
 * Salida: 0 hecho · 1 el sitio dijo que no · 2 mal llamado · 3 no hubo con quién hablar (sin sitio, sin aprobar, sin red, un
 * sitio de una versión anterior…).
 * Casos: scripts/tests/my-work.test.js
 */
const crypto = require('crypto');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const siteLink = () => require('./office/site-link.js');

const OPTIONS = { '--platform': 'platform', '--project': 'project', '--id': 'id', '--turn': 'turn', '--step': 'step', '--branch': 'branch', '--text-hash': 'text_hash' };
const FLAGS = { '--waiting': 'waiting', '--json': 'json' };

/** La huella de lo que se leyó de una tarjeta: cambia si cambia el título o el texto. */
const textHash = (title, text) => crypto.createHash('sha256').update(`${title || ''}\n${text || ''}`).digest('hex');

/** Lo que pide la línea de comandos: `{ command, ref, n, session, … }`, o `{ problem }` con lo que está mal. */
function parseArgs(argv, env = process.env) {
  const [command, ...rest] = argv;
  if (!command) return { problem: `uso: my-work.js ${Object.keys(COMMANDS).join('|')}` };
  if (!Object.hasOwn(COMMANDS, command)) return { problem: `no conozco «${command}»: va ${Object.keys(COMMANDS).join(', ')}` };
  const said = {};
  for (let i = 0; i < rest.length; i += 1) {
    if (FLAGS[rest[i]]) said[FLAGS[rest[i]]] = true;
    else if (!OPTIONS[rest[i]]) return { problem: `no conozco «${rest[i]}»` };
    else if (rest[i + 1] === undefined) return { problem: `${rest[i]} va con su valor` };
    else { said[OPTIONS[rest[i]]] = rest[i + 1]; i += 1; }
  }
  const { platform, project = null, id, turn, ...what } = said;
  const { needs } = COMMANDS[command];
  if (needs.includes('ref') && !(platform && id)) return { problem: `${command} va con la tarjeta: --platform <herramienta> --id <número>` };
  const session = require(path.join(ROOT, 'scripts', 'lib', 'live-sessions.js')).selfFromEnv(env);
  if (needs.includes('turn') && !/^[1-9]\d*$/.test(turn || '')) return { problem: `${command} va con el número del turno: --turn <n>` };
  if (needs.includes('turn') && !session) return { problem: 'no sé qué sesión es ésta: nombrala con la variable TYCON_SESSION_ID' };
  return { command, ref: platform && id ? { platform, project, id } : null, n: Number(turn), session, ...what };
}

/** `site.url` de la configuración, '' si no hay, o null si no se pudo leer: no es lo mismo que no tener sitio. */
function siteOf({ env, home }) {
  const { valores, errores } = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js')).cargar({ env, home });
  return (valores.site && valores.site.url) || (errores.length ? null : '');
}

/**
 * Le manda un comando al sitio, firmado con la llave de esta máquina. Devuelve su respuesta, o `{ ok: false, codigo }` con por
 * qué no hubo con quién hablar (las claves de UNREACHABLE). Nunca rechaza.
 */
async function askSite(comando, campos, { env = process.env, home = os.homedir(), site = siteOf({ env, home }), now = Date.now } = {}) {
  const none = (codigo) => ({ ok: false, codigo });
  if (!site) return none(site === null ? 'config' : 'sin_sitio');
  const SL = siteLink();
  const sdir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  if (SL.readLinkState(sdir) !== 'aprobada' || !SL.readKey(sdir)) return none('sin_aprobar');
  const { body, headers } = SL.signBoardRequest(sdir, site, { comando, ...campos }, now());
  const r = await SL.boardRequest(site, body, headers);
  if (r.error || !r.delTablero) return none('sin_red');
  const said = r.cuerpo && typeof r.cuerpo === 'object' ? r.cuerpo : {};
  if (r.status === 404) return none('no_atiende');
  if (r.status === 503 || r.status === 429 || said.codigo === 'firma_repetida') return none('ocupado');
  if (said.codigo === 'hora') return none('hora');
  if (r.status === 401 || r.status === 403) return none('sin_aprobar');
  // así contesta el sitio a un comando que no conoce
  if (Array.isArray(said.reglas) && said.reglas.some((x) => String(x).includes(`«${comando}»`))) return none('version_anterior');
  return typeof said.ok === 'boolean' ? said : none('sin_red');
}

/** Por qué no hubo con quién hablar. */
const UNREACHABLE = {
  sin_sitio: 'no hay un sitio configurado para tu organización (site.url)',
  config: 'no pude leer la configuración de esta máquina: está mal escrita, y por eso no sé cuál es el sitio',
  sin_aprobar: 'esta máquina no está aprobada en el sitio: la aprueba quien lo mantiene',
  sin_red: 'no pude hablar con el sitio: revisá la conexión y probá de nuevo',
  version_anterior: 'el sitio es de una versión anterior, que todavía no sabe hacer esto: falta actualizarlo',
  no_atiende: 'ese sitio no atiende máquinas, como el de demostración',
  hora: 'el reloj de esta máquina está corrido más de cinco minutos: ponelo en hora',
  ocupado: 'el sitio está cargando o tiene demasiados pedidos: probá en un rato',
};
const STATES = { waiting: 'espera a la persona', working: 'está en curso', asked: 'está pedida', ready: 'está para empezar' };

/** La frase de una respuesta que no es un sí. */
function explain(r, now = Date.now()) {
  if (UNREACHABLE[r.codigo]) return UNREACHABLE[r.codigo];
  const who = r.person ? `: la tiene ${r.person} en ${r.machine}, hasta ${when(r.until, now)}` : '';
  const state = STATES[r.state] ? `: ${STATES[r.state]}` : '';
  return `${r.motivo || `el sitio dijo que no (${r.codigo})`}${who}${state}`;
}

/** Una hora del sitio, en la de esta máquina: «las 9:20», «la 1:05», «el 3/12 a las 23:00». */
function when(ms, now) {
  const d = new Date(ms);
  const clock = `${d.getHours() === 1 ? 'la' : 'las'} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date(now).toDateString() ? clock : `el ${d.getDate()}/${d.getMonth() + 1} a ${clock}`;
}

const nameOf = ({ project, id }) => (String(project || '').includes('/') ? `${project}#${id}` : String(id));
const STEPS = { read: 'leer', plan: 'plan', build: 'programar', review: 'revisar', deliver: 'entregar' };
const WAITS = { plan: 'espera tu «Dale»', deliver: 'espera que mires el pedido de cambio' };

/** Una tarea en un renglón. El estado viene calculado del sitio. */
function line({ ref, state, step, since, branch }, now) {
  const from = since ? ` desde ${when(since, now)}` : '';
  const at = step && STEPS[step] ? `«${STEPS[step]}»` : null;
  const parts = {
    waiting: [`${WAITS[step] || 'espera una respuesta tuya'}${from}`],
    working: [`en curso${from}`, at && `va por ${at}`],
    asked: [`pedida${from}`, at && `quedó en ${at}`],
    ready: ['para empezar', at && `quedó en ${at}`],
  }[state];
  return [nameOf(ref), ...parts, branch && `en la rama ${branch}`].filter(Boolean).join(', ');
}

const onTurn = ({ ref, session, n }) => ({ ref, session, n });
/** Lo que se dijo de una tarea, sin lo que no se dijo: eso lo conserva el sitio. */
const said = (a) => Object.fromEntries(['step', 'waiting', 'branch', 'text_hash'].filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

/** Cada comando: qué necesita, qué le pide al sitio (`site(comando, campos)`) y qué dice cuando salió bien. */
const COMMANDS = {
  mine: {
    needs: [],
    run: (a, site, every) => site('work-mine', { every_minutes: every() }),
    say: (r, a, now) => {
      const order = Object.keys(STATES);
      const tasks = [...r.tasks].sort((x, y) => order.indexOf(x.state) - order.indexOf(y.state));
      return tasks.length ? tasks.map((t) => line(t, now)).join('\n') : 'no tenés tarjetas asignadas';
    },
  },
  ask: {
    needs: ['ref'],
    run: (a, site, every) => site('work-ask', { ref: a.ref, every_minutes: every() }),
    say: (r, a, now) => line({ ref: a.ref, state: r.state, since: r.at }, now),
  },
  step: {
    needs: ['ref', 'turn'],
    run: (a, site) => site('work-step', { ...onTurn(a), ...said(a) }),
    say: (r, a, now) => (r.state === 'waiting' ? line({ ref: a.ref, state: r.state, step: a.step, since: r.at, branch: a.branch }, now) : `${nameOf(a.ref)}: anotado`),
  },
  release: {
    needs: ['ref', 'turn'],
    run: async (a, site) => {
      const noted = a.branch === undefined ? { ok: true } : await site('work-step', { ...onTurn(a), branch: a.branch });
      return noted.ok ? site('work-release', onTurn(a)) : { ...noted, kept: true };
    },
    say: (r, a) => `${nameOf(a.ref)}: quedó libre`,
  },
};

/** Corre la línea de comandos y devuelve con qué número sale. Las pruebas pasan la casa, el sitio, el reloj y dónde escribir. */
async function run(argv, { env = process.env, home = os.homedir(), site, now = Date.now, out = (l) => process.stdout.write(`${l}\n`) } = {}) {
  const a = parseArgs(argv, env);
  if (a.problem) { out(a.problem); return 2; }
  const every = () => require('./office/my-assigned.js').everyMinutes({ env, home });
  const command = COMMANDS[a.command];
  const r = await command.run(a, (comando, campos) => askSite(comando, campos, { env, home, now, ...(site === undefined ? {} : { site }) }), every);
  if (a.json) out(JSON.stringify(r));
  else if (r.ok) out(command.say(r, a, now()));
  else out(`${explain(r, now())}${r.kept ? '. Por eso no la solté: sin --branch se suelta igual' : ''}`);
  return r.ok ? 0 : UNREACHABLE[r.codigo] ? 3 : 1;
}

module.exports = { run, parseArgs, askSite, explain, textHash, when, COMMANDS };

if (require.main === module) run(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { process.stderr.write(`my-work.js: ${(e && e.message) || e}\n`); process.exitCode = 1; });
