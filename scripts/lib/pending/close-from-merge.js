'use strict';
/**
 * close-from-merge.js — las fichas que un pedido dice que resuelve se cierran cuando el pedido entra a main.
 *
 * POR QUÉ EXISTE. Las fichas se cerraban a mano, y quedaban abiertas fichas ya resueltas. Cerrar por cualquier mención
 * de una ficha en el pedido cerraría también las que el pedido sólo toca a medias (una medición, un primer paso), así que
 * se cierra sólo lo que el pedido declara: un renglón «Cierra: T-12» (o «Cierra: T-12, T-13»; en inglés, «Closes: T-12»)
 * en un commit del pedido. Es la única regla, y la lectura es una sola (../pr-messages.js): la misma con que la oficina
 * lee los commits de un pedido que entró. Un título «fix(T-12): …» no declara nada, y la descripción del merge tampoco.
 *
 * QUÉ HACE. Con el commit de un merge que ya entró a main, lee los mensajes de los commits que trajo (del primer padre al
 * segundo, sin el mensaje del merge; si el merge tiene un solo padre, el suyo) y cierra cada ficha declarada como
 * hecha, por la puerta de los pendientes, con el número del pedido como motivo. Una ficha que no existe, que ya estaba cerrada o que la puerta no
 * pudo cerrar se anota (en la salida y en `close-from-merge.jsonl` de la carpeta de estado) y no falla nada: quien lo
 * llama es el latido de la retrospectiva, y un merge no se frena por una ficha.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PR = require(path.join(__dirname, '..', 'pr-messages.js'));
// el tope de todo el cierre: sin red, la puerta tarda hasta ~30 s por ficha, y quien lanza el latido tiene su propio plazo
const TOPE_MS = 40000;

/** Los renglones que empiezan como la marca y no la cumplen («Cierra: T-12.», «Cierra T-12», «Closes: T-12 and T-13»). */
const marcasRaras = (textos) => PR.oddMarksOf(textos);

/** Las fichas que declaran los textos, sin repetir y en orden, con la forma del tablero («T-12»). */
const fichasDe = (textos) => PR.closesOf(textos);

const gitDe = (repo, args) => {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
};

/**
 * Los mensajes de los commits del pedido que entró con `merge`: `{ textos, pedido }` (`pedido`, el número de «Merge pull
 * request #N», o null), o `{ error }` si git no los dio.
 */
function textosDelMerge(repo, merge, git = gitDe) {
  const r = PR.mergeMessages(repo, merge, git);
  return r.error ? { error: r.error } : { textos: r.messages, pedido: r.pedido };
}

/** Anota un resultado en la carpeta de estado. Nunca tira: sin anotar, el resultado igual sale por la salida. */
function anotar(home, fila) {
  try {
    const dir = require(path.join(__dirname, '..', '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(home);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'close-from-merge.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), ...fila })}\n`);
  } catch (_) { /* el renglón ya salió por la salida */ }
}

/**
 * Cierra las fichas que declara el merge. `{ cerradas, notas }`: `notas`, un renglón por lo que no se pudo (y por un merge
 * que no se pudo leer). Nunca tira. `run` y `git` se inyectan en las pruebas.
 */
async function cerrarDelMerge({ repo, merge, home = os.homedir(), run = null, git = gitDe, topeMs = TOPE_MS } = {}) {
  const cerradas = [];
  const notas = [];
  const hasta = Date.now() + topeMs;
  try {
    const t = textosDelMerge(repo, merge, git);
    if (t.error) { notas.push(`las fichas del merge: ${t.error}`); return { cerradas, notas }; }
    for (const l of marcasRaras(t.textos)) notas.push(`una marca que no entendí: «${l.slice(0, 80)}» (la forma es «Cierra: T-12» o «Cierra: T-12, T-13», sola en su renglón; en inglés, «Closes: T-12»)`);
    const ids = fichasDe(t.textos);
    if (!ids.length) return { cerradas, notas };
    const puerta = run || require(path.join(__dirname, 'pending.js')).run;
    const motivo = `entró a main con ${t.pedido ? `el pedido #${t.pedido} ` : ''}(${String(merge).slice(0, 9)})`;
    const pedido = t.pedido;
    for (const id of ids) {
      if (Date.now() >= hasta) {
        notas.push(`${id}: no la cerré (sin tiempo: el cierre tiene ${Math.round(topeMs / 1000)} s en total)`);
        anotar(home, { merge, pedido, id, resultado: 'no-cerrada', motivo: 'sin tiempo' });
        continue;
      }
      let r;
      try { r = await puerta('pending.close', { id, outcome: 'hecho', reason: motivo }, { home }); } catch (e) { r = { ok: false, reason: 'falla', detail: (e && e.message) || String(e) }; }
      if (r && r.ok) { cerradas.push(id); anotar(home, { merge, pedido, id, resultado: 'cerrada', motivo }); continue; }
      const por = `${(r && r.reason) || 'sin respuesta'}${r && r.detail ? `: ${String(r.detail).split('\n')[0]}` : ''}`;
      notas.push(`${id}: no la cerré (${por})`);
      anotar(home, { merge, pedido, id, resultado: 'no-cerrada', motivo: por });
    }
  } catch (e) { notas.push(`las fichas del merge: ${(e && e.message) || e}`); }
  return { cerradas, notas };
}

module.exports = { MARCA: PR.CLOSES_MARK, TOPE_MS, fichasDe, marcasRaras, textosDelMerge, cerrarDelMerge };
