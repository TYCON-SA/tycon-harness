'use strict';
/*
 * work-store.js — los turnos que da el sitio: uno por tarjeta, para que dos sesiones no hagan lo mismo. Vencen solos.
 *
 * Lo pide una máquina aprobada por la puerta firmada del sitio (server.js), que dice quién pide: nunca sale del mensaje.
 *
 * EL DISCO, `SITE_DATA_DIR/work/turns/<huella de la tarjeta>/<n>/`: `who.json` (quién lo tiene), `until-<ms>` (hasta cuándo,
 * uno por renovación), `released` (se soltó, con la hora adentro; vacío también cuenta) y `lost` (se perdió en la carrera: no se
 * le dio a nadie). Nada se reescribe: renombrar encima de otro archivo falla en Windows y en un disco de red. De la tarjeta queda
 * su huella; su título, nunca. En qué va cada tarea vive al lado, en `work/progress/` (work-progress.js).
 *
 * POR QUÉ NUNCA HAY DOS. Crear una carpeta que no existía le sale bien a uno solo, también con dos copias del sitio sobre el
 * mismo disco. Un número vale desde que tiene su `until-`, que se escribe último: lo que se cortó antes no traba la tarjeta.
 * Y quien escribe uno vuelve a mirar antes de contestar que sí: si ve otro vigente, suelta el suyo. Si los dos se ven, los
 * dos lo sueltan y se vuelve a pedir.
 *
 * LÍMITES. De quién es una tarjeta lo dice la máquina de esa persona, con la lista que manda: alcanza entre compañeros, y no es
 * una barrera contra quien cambie su arnés. De cada tarjeta que se tomó alguna vez queda su último número. Entre dos copias del sitio con la hora corrida, o sobre un disco de red que muestra tarde lo que escribió la otra,
 * una renovación justo al vencer puede cruzarse con un pedido. Y dos tarjetas de la misma herramienta con el mismo número, en
 * dos organizaciones, comparten el turno.
 *
 * Casos: scripts/tests/site-work-store.test.js
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { createProgress, wrongField } = require('./work-progress.js');

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const TURN_MS = 30 * MIN;
const RENEW_MS = 5 * MIN;
// cuánto se espera a quien dejó un número a medio escribir: dos segundos, contados por vueltas
const LOOK_MS = 100;
const LOOKS = 20;
const KEEP_MS = 30 * DAY;
// los números que quedan de cada tarjeta: una máquina que pide y suelta sin parar no llena el disco
const KEEP_TURNS = 20;
// una lectura vale tres intervalos de la máquina que pide
const READS = 3;
const TEXT_MAX = 200;
// lo que necesita cada comando: uno sobre un turno, la tarjeta, quién lo tiene y su número
const TURN = ['ref', 'session', 'n'];
const NEEDS = { 'work-take': ['ref', 'session'], 'work-renew': TURN, 'work-release': TURN, 'work-check': TURN, 'work-step': TURN, 'work-ask': ['ref'], 'work-mine': [] };
const COMMANDS = Object.keys(NEEDS);

const ok = (body) => ({ status: 200, cuerpo: { ok: true, ...body } });
const no = (codigo, motivo, extra = {}, status = 409) => ({ status, cuerpo: { ok: false, codigo, motivo, ...extra } });

const isText = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= TEXT_MAX;
const lower = (v) => String(v || '').trim().toLowerCase();

/** Qué tarjeta es. El proyecto cuenta sólo si lleva una barra (`dueño/repo`): ahí el número es de cada repo. */
function keyOf({ platform, project, id }) {
  const p = lower(project);
  return JSON.stringify([lower(platform), p.includes('/') ? p : '', lower(id).replace(/^#/, '')]);
}
const turnsFolder = (dataDir) => path.join(dataDir, 'work', 'turns');
const cardFolder = (dataDir, ref) => path.join(turnsFolder(dataDir), crypto.createHash('sha256').update(keyOf(ref)).digest('hex'));

/** Lo que le falta a un pedido para poder atenderlo, o null. */
function missing({ comando, ref, session, n }) {
  const needs = (what) => NEEDS[comando].includes(what);
  if (needs('ref') && (!ref || typeof ref !== 'object' || !isText(ref.platform) || !isText(ref.id) || !(ref.project == null || isText(ref.project)))) return 'la tarjeta: su herramienta y su número, y el proyecto si los números son de cada uno';
  if (needs('session') && !isText(session)) return 'qué sesión pide';
  if (needs('n') && !(Number.isInteger(n) && n > 0)) return 'el número del turno';
  return null;
}

/**
 * Los turnos de un sitio. `cardListsOf(persona)` da `{ person, lists }`: su nombre en el sitio y la última lista buena de
 * cada herramienta. Sin `dataDir` no hay turnos: un reinicio los daría de nuevo.
 */
function createWorkStore({ dataDir = null, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), fsp = fs.promises, log = () => {}, cardListsOf }) {
  const names = async (dir) => { try { return await fsp.readdir(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
  const put = (folder, n, name, text = '') => fsp.writeFile(path.join(folder, String(n), name), text, { mode: 0o600 });
  // null: todavía no lo escribió, o se cortó al escribirlo. Un disco que no deja leer no es «no es suyo»: sale como falla
  const readJson = async (file) => {
    try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch (e) {
      if (e.code === 'ENOENT' || e instanceof SyntaxError) return null;
      throw e;
    }
  };
  const whoOf = (folder, n) => readJson(path.join(folder, String(n), 'who.json'));
  /** Espera hasta dos segundos a que `look` encuentre lo que otro dejó a medio escribir. */
  const waitFor = async (look) => {
    for (let looks = 0; looks < LOOKS; looks += 1) { const found = await look(); if (found) return found; await sleep(LOOK_MS); }
    return look();
  };
  const short = (folder) => path.basename(folder).slice(0, 12);
  /** Borra lo que sobra. Si no se puede, queda en el registro y quien lo pidió sigue. */
  const drop = async (f) => { try { await fsp.rm(f, { recursive: true, force: true }); } catch (e) { log(`turnos: no pude borrar ${path.relative(turnsFolder(dataDir), f)} (${e.code || e.message})`); } };
  const isMe = (who, me) => Boolean(who) && who.session === me.session && who.machine === me.machine;
  const holder = (t) => (t && t.who ? { person: t.who.person, machine: t.who.machine, until: t.until } : {});

  // cada tarjeta atiende un pedido por vez en este proceso; entre dos copias del sitio cuida el disco
  const lines = new Map();
  function inLine(folder, fn) {
    const answer = (lines.get(folder) || Promise.resolve()).then(fn);
    const end = answer.catch(() => {}).then(() => { if (lines.get(folder) === end) lines.delete(folder); });
    lines.set(folder, end);
    return answer;
  }

  /** Los números de una tarjeta, del más alto al más bajo. Un `until` null es uno a medio escribir. */
  async function read(folder) {
    const turns = await Promise.all((await names(folder)).filter((x) => /^[1-9]\d*$/.test(x)).map(async (x) => {
      const files = await names(path.join(folder, x));
      const untils = files.map((f) => /^until-(\d+)$/.exec(f)).filter(Boolean).map((m) => Number(m[1]));
      const until = untils.length ? Math.max(...untils) : null;
      const released = files.includes('released');
      const live = !released && until > now();
      const who = live ? await whoOf(folder, x) : null;
      if (live && !who) log(`turnos: el ${x} de la tarjeta ${short(folder)} está vigente y su who.json falta o no se entiende`);
      return { n: Number(x), until, untils, released, lost: files.includes('lost'), live, who };
    }));
    return turns.sort((a, b) => b.n - a.n);
  }

  /**
   * El último turno que se dio, o null, con `since`: desde que se dio o, si terminó, desde que terminó (null si no quedó escrito).
   * Uno a medio escribir, o que se perdió en la carrera, no se le dio a nadie.
   */
  async function lastTurn(folder) {
    const turns = (await read(folder)).filter((t) => t.until !== null && !t.lost);
    const t = turns.find((x) => x.live) || turns[0];
    if (!t) return null;
    if (t.live) return { ...t, since: (t.who && t.who.at) || Math.min(...t.untils) - TURN_MS };
    return { ...t, since: t.released ? Number(await fsp.readFile(path.join(folder, String(t.n), 'released'), 'utf8')) || null : t.until };
  }
  const progress = dataDir && createProgress({ root: path.join(dataDir, 'work', 'progress'), now, fsp, names, readJson, drop, waitFor, lastTurn: (card) => lastTurn(path.join(turnsFolder(dataDir), card)) });

  /**
   * Le pone la hora al número `n` y vuelve a mirar: `{ until }`, o `{ lost }` con otro que le gana, después de soltar el suyo.
   * Si el disco falla en el medio, saca esa hora: quien lee «disco» no puede quedar con un turno que no sabe que tiene.
   */
  async function extend(folder, n, beats) {
    const until = now() + TURN_MS;
    const mark = `until-${until}`;
    try {
      await put(folder, n, mark);
      const others = (await read(folder)).filter((t) => t.n !== n);
      if (!others.some(beats)) return { until };
      await put(folder, n, 'released', String(now()));
      return { lost: others.find((t) => t.live) || null };
    } catch (e) {
      await drop(path.join(folder, String(n), mark));
      throw e;
    }
  }
  const isLive = (t) => t.live;
  const given = (n, until) => ok({ n, until, renew_every_ms: RENEW_MS });
  const taken = (t) => no('tomada', 'la tiene otra sesión', holder(t));

  /** Las lecturas de una herramienta, de la más nueva a la más vieja, y cuáles son recientes para la máquina que pide. */
  function readings(lists, platform, everyMinutes) {
    const every = Math.min(1440, Math.max(1, Number.isFinite(everyMinutes) ? everyMinutes : 5)) * MIN;
    const readAt = (l) => Date.parse(l.medido_en);
    const ofTool = lists.filter((l) => lower(l.plataforma) === lower(platform)).sort((a, b) => readAt(b) - readAt(a));
    return { ofTool, fresh: ofTool.filter((l) => now() - readAt(l) <= READS * every) };
  }

  /** Por qué no se le puede dar a esa persona, o null si la tarjeta es suya. Una lista vieja o cortada no dice «no». */
  function refusal(ref, lists, everyMinutes) {
    const { ofTool, fresh } = readings(lists, ref.platform, everyMinutes);
    const unread = (motivo) => no('sin_leer', motivo, { read_at: ofTool.length ? ofTool[0].medido_en : null });
    if (!fresh.length) return unread('el sitio no tiene una lectura reciente de esa herramienta');
    const key = keyOf(ref);
    if (fresh.some((l) => l.pedidos.some((p) => keyOf({ platform: l.plataforma, project: p.proyecto, id: p.id }) === key))) return null;
    if (fresh.some((l) => l.recortado)) return unread('no está en la lista, que llegó cortada');
    return no('no_es_tuya', 'no está entre tus tarjetas asignadas');
  }

  async function take(folder, me, why) {
    let turns = await read(folder);
    const own = turns.find((t) => t.live && isMe(t.who, me));
    if (own) {
      const r = await extend(folder, own.n, isLive);
      return r.until ? given(own.n, r.until) : taken(r.lost);
    }
    const not = why();
    if (not) return not;
    for (let looks = 0; ; looks += 1) {
      const live = turns.find(isLive);
      if (live) return taken(live);
      const halfWritten = turns.length && turns[0].until === null && !turns[0].released;
      if (!halfWritten || looks === LOOKS) break;
      await sleep(LOOK_MS);
      turns = await read(folder);
    }
    const n = (turns.length ? turns[0].n : 0) + 1;
    for (const t of turns.slice(KEEP_TURNS - 1)) await drop(path.join(folder, String(t.n)));
    await fsp.mkdir(folder, { recursive: true, mode: 0o700 });
    try { await fsp.mkdir(path.join(folder, String(n)), { mode: 0o700 }); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      return taken((await read(folder)).find(isLive));
    }
    await put(folder, n, 'who.json', JSON.stringify({ ...me, at: now() }));
    // también le gana un número más alto ya suelto: si no, un proceso lento recibiría uno más bajo que el último dado
    const r = await extend(folder, n, (t) => t.live || t.n > n);
    if (r.until) return given(n, r.until);
    await put(folder, n, 'lost');
    return taken(r.lost);
  }

  /** La deja pedida sin dar un turno. Lo que ya empezó no se pide: contesta en qué está. */
  async function ask(folder, me, why) {
    const not = why();
    if (not) return not;
    const r = await progress.ask(path.basename(folder), me);
    return r.state === 'asked' ? ok({ state: r.state, by: r.ask.by, at: r.ask.at }) : no('ya_empezada', 'ya la empezaron', { state: r.state });
  }

  /**
   * En qué va cada tarjeta de esa persona, y quién las está trabajando. De cada herramienta, las de sus lecturas recientes o,
   * sin ninguna, las de la última: la lista vieja de una máquina apagada no muestra lo que ya pasó a otra persona.
   */
  async function tasksOf(lists, everyMinutes) {
    if (!lists.length) return no('sin_leer', 'el sitio todavía no recibió tus tarjetas', { read_at: null });
    const cards = new Map();
    for (const platform of new Set(lists.map((l) => lower(l.plataforma)))) {
      const { ofTool, fresh } = readings(lists, platform, everyMinutes);
      for (const l of fresh.length ? fresh : ofTool.slice(0, 1)) {
        for (const p of l.pedidos) {
          const ref = { platform: l.plataforma, project: p.proyecto ?? null, id: p.id };
          if (!cards.has(keyOf(ref))) cards.set(keyOf(ref), ref);
        }
      }
    }
    const seen = await Promise.all([...cards.values()].map(async (ref) => ({ ref, ...(await progress.look(path.basename(cardFolder(dataDir, ref)))) })));
    return ok({
      turns: seen.filter(({ turn }) => turn && turn.live).map(({ ref, turn }) => ({ ref, n: turn.n, ...holder(turn) })),
      tasks: seen.map(({ ref, state, since, step, ask: asked }) => {
        const last = step || { step: null, branch: null, text_hash: null };
        return { ref, state, step: last.step, since, branch: last.branch, text_hash: last.text_hash, asked_by: state === 'asked' ? asked.by : null };
      }),
    });
  }

  /** Renovar, soltar, preguntar o anotar con el número `n`. Uno vencido no revive, y sólo a quien lo tuvo se le dice quién la tiene. */
  async function keep(doc, folder, me) {
    const { comando, n } = doc;
    const turns = await read(folder);
    const own = turns.find((t) => t.n === n);
    const mine = Boolean(own) && isMe(await whoOf(folder, n), me);
    const old = (t) => no('turno_viejo', 'ese turno ya no vale: se pide de nuevo', mine ? holder(t) : {});
    if (!mine || !own.live) return old(turns.find(isLive));
    if (comando === 'work-check') return given(n, own.until);
    if (comando === 'work-release') { await put(folder, n, 'released', String(now())); return ok({ n }); }
    if (comando === 'work-step') return ok(await progress.annotate(path.basename(folder), n, me, doc));
    const r = await extend(folder, n, isLive);
    return r.until ? given(n, r.until) : old(r.lost);
  }

  /**
   * De cada tarjeta quedan su número más alto, los de los últimos 30 días y, de cada uno, su última renovación. Una tarjeta
   * que no se puede limpiar queda en el registro, y sigue con las demás.
   */
  async function clean() {
    for (const card of (await names(turnsFolder(dataDir))).filter((x) => /^[0-9a-f]{64}$/.test(x))) {
      const folder = path.join(turnsFolder(dataDir), card);
      await inLine(folder, async () => {
        for (const [i, t] of (await read(folder)).entries()) {
          const dir = path.join(folder, String(t.n));
          const last = t.until === null ? (await fsp.stat(dir)).mtimeMs : t.until;
          if (i && last < now() - KEEP_MS) await drop(dir);
          else for (const u of t.untils) if (u !== t.until) await drop(path.join(dir, `until-${u}`));
        }
      }).catch((e) => log(`turnos: no pude limpiar la tarjeta ${short(folder)} (${e.code || e.message})`));
    }
  }
  /** De cada tarjeta quedan la última anotación y el último pedido. En la misma fila que sus turnos: nadie anota mientras tanto. */
  async function cleanProgress() {
    for (const card of await progress.cards()) await inLine(path.join(turnsFolder(dataDir), card), () => progress.trim(card, 1)).catch((e) => log(`turnos: no pude limpiar lo anotado de ${short(card)} (${e.code || e.message})`));
  }
  const cleanAll = () => clean().then(cleanProgress);
  // con el primer pedido de cada día, que no la espera
  let cleanedOn = null;
  function cleanOnceADay() {
    const day = Math.floor(now() / DAY);
    if (day === cleanedOn) return;
    cleanedOn = day;
    cleanAll().catch((e) => log(`turnos: la limpieza no terminó (${e.code || e.message})`));
  }

  /** Atiende un pedido ya firmado: `{ status, cuerpo }`. `quien`: la persona y la máquina de la clave que firmó. */
  async function handle(doc, quien) {
    const lacks = missing(doc);
    if (lacks) return no('pedido', `al pedido le falta ${lacks}`, {}, 422);
    const wrong = wrongField(doc);
    if (wrong) return no('cuerpo', wrong, {}, 422);
    if (!dataDir) return no('sin_disco', 'el sitio no tiene disco: no da turnos (falta SITE_DATA_DIR)');
    const { person, lists } = cardListsOf(quien.persona);
    const me = { person, machine: quien.maquina, session: doc.session };
    cleanOnceADay();
    try {
      if (doc.comando === 'work-mine') return await tasksOf(lists, doc.every_minutes);
      const folder = cardFolder(dataDir, doc.ref);
      const why = () => refusal(doc.ref, lists, doc.every_minutes);
      const attend = { 'work-take': () => take(folder, me, why), 'work-ask': () => ask(folder, me, why) }[doc.comando] || (() => keep(doc, folder, me));
      return await inLine(folder, attend);
    } catch (e) {
      log(`turnos: ${doc.comando} falló (${e.code || e.message})`);
      return no('disco', `el disco del sitio no lo dejó (${e.code || 'error'})`, {}, 500);
    }
  }

  return { handle, clean: cleanAll };
}

module.exports = { createWorkStore, cardFolder, COMMANDS };
