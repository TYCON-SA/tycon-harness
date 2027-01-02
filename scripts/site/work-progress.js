'use strict';
/*
 * work-progress.js — en qué va cada tarea: su paso, si espera a la persona y en qué rama quedó, para que otra sesión siga
 * desde ahí. Y pedir una tarjeta sin tomarla.
 *
 * Lo usa work-store.js, que dice quién puede: para anotar hay que tener el turno, y para pedir, tener la tarjeta asignada.
 *
 * EL DISCO, `SITE_DATA_DIR/work/progress/<huella de la tarjeta>/`: `step-<n>-<ms>.json` (una anotación entera, con lo que no
 * cambió copiado de la anterior) y `ask-<n>/who.json` (quién la pidió). `<n>` es el número del turno: el que tiene quien
 * anota, o el último que hubo cuando se la pidió. Dice qué vino después de qué sin comparar las horas de dos copias del sitio.
 * Nada se reescribe, y un archivo que no se lee entero no cuenta: vale el anterior. El título y el plan, nunca.
 *
 * EL ESTADO lo calcula `stateOf`, y nadie más: la terminal, las pantallas y el comentario en la tarjeta dicen lo mismo.
 *
 * Casos: scripts/tests/site-work-progress.test.js
 */
const crypto = require('crypto');
const path = require('path');

/** Lo que se puede anotar, y cómo tiene que ser cada dato. La rama la lee otra persona en su terminal: sin caracteres que no se ven. */
const FIELDS = {
  step: (v) => ['read', 'plan', 'build', 'review', 'deliver'].includes(v),
  waiting: (v) => typeof v === 'boolean',
  branch: (v) => typeof v === 'string' && /^[^\p{C}\p{Zl}\p{Zp}]{1,200}$/u.test(v),
  text_hash: (v) => typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v),
};
const CARRIES = { 'work-step': ['ref', 'session', 'n', ...Object.keys(FIELDS)], 'work-ask': ['ref', 'every_minutes'] };

/** Qué dato del pedido no va, o null. Se dice cuál es, nunca cuánto vale: puede ser el título de una tarjeta. */
function wrongField({ comando, ...doc }) {
  const carries = CARRIES[comando];
  if (!carries) return null;
  const unknown = [...Object.keys(doc).filter((k) => !carries.includes(k)), ...Object.keys(doc.ref).filter((k) => !['platform', 'project', 'id'].includes(k))];
  if (unknown.length) return `el pedido trae un dato que no va: ${unknown[0].slice(0, 40)}`;
  if (comando !== 'work-step') return null;
  const said = Object.keys(FIELDS).filter((k) => k in doc);
  if (!said.length) return `no hay nada que anotar: va alguno de ${Object.keys(FIELDS).join(', ')}`;
  const bad = said.find((k) => !FIELDS[k](doc[k]));
  return bad ? `ese valor no sirve para ${bad}` : null;
}

/**
 * En qué está una tarea y desde cuándo: `{ state, since }`. `turn`: el último turno que se dio, `{ n, live, since }`, con
 * `since` desde que se dio o, si terminó, desde que terminó. `step` y `ask`: la última anotación y el último pedido. Lo de un
 * turno anterior al último ya no dice en qué está. Con el mismo número, el pedido es posterior: una en curso no se puede pedir.
 */
function stateOf(turn, step, ask) {
  const counts = (x) => Boolean(x) && x.n >= (turn ? turn.n : 0);
  const asked = counts(ask) && !(step && step.n > ask.n);
  if (counts(step) && step.waiting && !asked) return { state: 'waiting', since: step.at };
  if (turn && turn.live) return { state: 'working', since: turn.since };
  if (asked) return { state: 'asked', since: ask.at };
  return { state: 'ready', since: turn ? turn.since : null };
}

/**
 * Lo guardado de las tarjetas que viven en `root`, cada una en su carpeta, con su huella por nombre. `lastTurn(huella)` da su
 * último turno. Lo demás es del guardado de los turnos: leer y borrar sabiendo qué hacer con lo que no está, y `waitFor`, que
 * espera hasta dos segundos a quien dejó algo a medio escribir.
 */
function createProgress({ root, now, fsp, names, readJson, drop, waitFor, lastTurn }) {
  const dirOf = (card) => path.join(root, card);

  /** Escribe al lado y le pone el nombre al final: quien lee ve el archivo entero o no lo ve. */
  async function put(file, body) {
    const draft = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      await fsp.writeFile(draft, JSON.stringify(body), { mode: 0o600 });
      await fsp.rename(draft, file);
    } catch (e) { await drop(draft); throw e; }
  }

  /** Lo que hay de una tarjeta: las anotaciones y los pedidos, de lo más nuevo a lo más viejo, y el último entero de cada uno. */
  async function saved(card) {
    const files = await names(dirOf(card));
    const found = (re) => files.map((f) => re.exec(f)).filter(Boolean).map((m) => ({ name: m[0], n: Number(m[1]), ms: Number(m[2]) || 0, draft: Boolean(m[3]) })).sort((a, b) => b.n - a.n || b.ms - a.ms);
    const whole = async (list, inside) => {
      for (const x of list.filter((y) => !y.draft)) {
        const body = await readJson(path.join(dirOf(card), x.name, inside));
        if (body) return { ...body, ...x };
      }
      return null;
    };
    const steps = found(/^step-(\d+)-(\d+)\.json(\.\w+\.tmp)?$/);
    const asks = found(/^ask-(\d+)$/);
    return { steps, asks, step: await whole(steps, ''), ask: await whole(asks, 'who.json') };
  }

  /** Una tarea: su último turno, lo último guardado y en qué está. */
  async function look(card) {
    const [turn, { step, ask }] = await Promise.all([lastTurn(card), saved(card)]);
    return { turn, step, ask, ...stateOf(turn, step, ask) };
  }

  /**
   * Deja la última anotación entera y el último pedido, y los `keep - 1` anteriores. Lo que es más nuevo que el último entero no
   * se toca: lo puede estar escribiendo otro.
   */
  async function trim(card, keep) {
    const { steps, asks, step, ask } = await saved(card);
    for (const [list, last] of [[steps, step], [asks, ask]]) {
      if (last) for (const old of list.slice(list.findIndex((x) => x.name === last.name) + keep)) await drop(path.join(dirOf(card), old.name));
    }
  }

  /**
   * Anota lo que dice `doc` con el turno `n`, y contesta `{ state, at }`. Que espera se conserva sólo si no se manda un paso y la
   * anotación de antes es de este mismo turno: con uno nuevo, la tarea ya dejó de esperar.
   */
  async function annotate(card, n, me, doc) {
    const { step: last } = await saved(card);
    const same = Boolean(last) && last.n === n;
    const said = 'step' in doc || 'waiting' in doc;
    // por encima de la anterior aunque el reloj del sitio atrase
    const ms = Math.max(now(), same ? last.ms + 1 : 0);
    const copied = (k) => (k in doc ? doc[k] : last ? last[k] : null);
    const at = said || !same ? ms : last.at;
    const textHash = copied('text_hash');
    await fsp.mkdir(dirOf(card), { recursive: true, mode: 0o700 });
    await put(path.join(dirOf(card), `step-${n}-${ms}.json`), {
      step: copied('step'), waiting: 'waiting' in doc ? doc.waiting : !said && same && last.waiting, branch: copied('branch'), text_hash: textHash && textHash.toLowerCase(),
      by: me.person, machine: me.machine, at,
    });
    // queda también la anterior: quien la está leyendo justo ahora encuentra una entera
    await trim(card, 2);
    return { state: (await look(card)).state, at };
  }

  /**
   * La deja pedida, y devuelve cómo quedó. Crear la carpeta le sale bien a uno solo; el que llega segundo espera lo que escribe el
   * primero y, si se cortó, lo escribe él. Al final se vuelve a mirar: una sesión pudo tomarla mientras tanto.
   */
  async function ask(card, me) {
    const before = await look(card);
    if (before.state !== 'ready') return before;
    const mine = path.join(dirOf(card), `ask-${before.turn ? before.turn.n : 0}`);
    const who = path.join(mine, 'who.json');
    await fsp.mkdir(dirOf(card), { recursive: true, mode: 0o700 });
    let first = true;
    try { await fsp.mkdir(mine, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; first = false; }
    if (first || !(await waitFor(() => readJson(who)))) await put(who, { by: me.person, at: now() });
    await trim(card, 2);
    return look(card);
  }

  return { look, annotate, ask, trim, cards: () => names(root) };
}

module.exports = { createProgress, stateOf, wrongField };
