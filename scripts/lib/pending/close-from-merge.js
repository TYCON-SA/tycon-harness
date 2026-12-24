'use strict';
/**
 * close-from-merge.js — las fichas que un pedido dice que resuelve se cierran cuando el pedido entra a main.
 *
 * POR QUÉ EXISTE. Las fichas se cerraban a mano, y quedaban abiertas fichas ya resueltas. Cerrar por cualquier mención
 * de una ficha en el pedido cerraría también las que el pedido sólo toca a medias (una medición, un primer paso), así que
 * se cierra sólo lo que el pedido declara: un renglón «Cierra: T-12» (o «Cierra: T-12, T-13»; en inglés, «Closes: T-12»)
 * en un commit del pedido. En vez del número vale la clave de una ficha abierta («Cierra: mi-clave»): se busca entre las
 * abiertas, y una que no está se dice como marca que no se entendió. Es la única regla, y la lectura es una sola (../pr-messages.js): la misma con que la oficina
 * lee los commits de un pedido que entró. Un título «fix(T-12): …» no declara nada, y la descripción del merge tampoco.
 *
 * QUÉ HACE. Con el commit de un merge que ya entró a main, lee los mensajes de los commits que trajo (del primer padre al
 * segundo, sin el mensaje del merge; si el merge tiene un solo padre, el suyo) y cierra cada ficha declarada como
 * hecha, por la puerta de los pendientes, con el número del pedido como motivo. Una ficha que no existe, que ya estaba cerrada o que la puerta no
 * pudo cerrar se anota (en la salida y en `close-from-merge.jsonl` de la carpeta de estado) y no falla nada: un merge no
 * se frena por una ficha. Al cerrar una, dice también las abiertas que se le parecen y el pedido no nombró (`similarTo` de
 * la puerta): un pedido suele resolver fichas que no declara.
 *
 * QUIÉN LO LLAMA. El cuidador de pedidos, cuando ve que un pedido entró, con los mensajes que da la plataforma, y avisa a
 * la coordinadora lo que no pudo cerrar. Y el latido de la retrospectiva, con git. El latido solo no alcanza: en un pedido
 * que entra por la cola lo pide el cierre de turno de la sesión que abrió el pedido, y esa sesión suele haber terminado
 * al traspasarlo; las fichas quedaban abiertas sin ningún aviso. Lo que cerró uno, el otro lo encuentra cerrado
 * (`yaCerrada`), y eso no es una falla.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnGit } = require('../clean-git-env.js');

const PR = require(path.join(__dirname, '..', 'pr-messages.js'));
// el tope de todo el cierre: sin red, la puerta tarda hasta ~30 s por ficha (~45 s si el cierre falla y relee), más una
// lectura de la lista antes de cerrar; quien lanza el latido tiene su propio plazo, y lo que no entra se anota
const TOPE_MS = 40000;

/** Los renglones que empiezan como la marca y no la cumplen («Cierra: T-12.», «Cierra T-12», «Closes: T-12 and T-13»). */
const marcasRaras = (textos) => PR.oddMarksOf(textos);

/** Las fichas que declaran los textos, sin repetir y en orden, con la forma del tablero («T-12»). */
const fichasDe = (textos) => PR.closesOf(textos);

const PD = () => require(path.join(__dirname, 'pending.js'));
/**
 * Lo que nombra un renglón «Cierra: a, b» que no tiene la forma de la marca, si cada parte puede ser un número o una
 * clave de ficha (sin espacios): `['a', 'b']`. Si alguna no puede serlo, ninguna: el renglón se dice como marca rara.
 */
function clavesDe(linea) {
  const m = /^(?:Cierra|Closes):[ \t]*(.+?)[ \t]*$/i.exec(String(linea || '').trim());
  if (!m) return [];
  const partes = m[1].split(',').map((x) => x.trim());
  return partes.every((x) => PD().KEY.test(x)) ? partes : [];
}

const gitDe = (repo, args) => {
  // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
  const r = spawnGit(String(repo), args, { timeout: 'none', maxBuffer: 16 * 1024 * 1024 });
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
 * ¿La puerta no la cerró porque ya estaba cerrada? Otro camino la cerró antes (el latido, el cuidador, una persona). Una
 * ficha del tablero que no anotó la puerta dice «ya está hecha»: también está cerrada.
 */
const yaCerrada = (r) => Boolean(r && r.reason === 'no_encontrado' && /ya está (?:cerrad|hech)/.test(String(r.detail || '')));

/**
 * Cierra las fichas que declara el merge. `{ cerradas, notas, fallas }`: `notas`, un renglón por lo que no se pudo (y por
 * un merge que no se pudo leer); `fallas`, `{ id, por, yaCerrada }` por cada ficha declarada que no cerró. Nunca tira.
 * `textos` (con `pedido`): los mensajes de los commits del pedido como los da la plataforma, en vez de leerlos con git de
 * una copia del repo; así cierra el cuidador de pedidos, que no tiene la copia. `run` y `git` se inyectan en las pruebas.
 */
async function cerrarDelMerge({ repo, merge, home = os.homedir(), run = null, listar = undefined, git = gitDe, topeMs = TOPE_MS, textos = null, pedido: pedidoDado = null } = {}) {
  const cerradas = [];
  const notas = [];
  const fallas = [];
  const hasta = Date.now() + topeMs;
  try {
    const t = Array.isArray(textos) ? { textos: textos.map((x) => String(x || '')), pedido: pedidoDado === null ? null : String(pedidoDado) } : textosDelMerge(repo, merge, git);
    if (t.error) { notas.push(`las fichas del merge: ${t.error}`); return { cerradas, notas, fallas }; }
    const puerta = run || require(path.join(__dirname, 'pending.js')).run;
    const ids = fichasDe(t.textos);
    const raras = marcasRaras(t.textos);
    // las fichas abiertas, leídas una vez y antes de cerrar: para la clave de una marca y para decir las que se parecen
    // `listar`: de dónde sale la lista. Sin pasarlo, de la puerta de verdad; con una puerta inyectada (las pruebas) y sin
    // `listar`, no se lee: esas pruebas cuentan sólo los cierres
    const leerLista = listar !== undefined ? listar : run ? null : () => puerta('pending.list', {}, { home });
    let abiertas = [];
    let leida = false;
    if (leerLista && (ids.length || raras.some((l) => clavesDe(l).length))) {
      // sin la lista se cierra igual por número; se dice, para que una clave que no se encontró no parezca mal escrita
      let porque = null;
      try {
        const l = await leerLista();
        if (l && l.ok && Array.isArray(l.value)) { abiertas = l.value; leida = true; }
        else porque = (l && (l.detail || l.reason)) || 'la puerta no contestó una lista';
      } catch (e) { porque = (e && e.message) || String(e); }
      if (porque) notas.push(`no pude leer las fichas abiertas (${String(porque).split('\n')[0]}): cierro sólo por número, y no digo las que se parecen`);
    }
    // «Cierra: <clave>»: la clave de una ficha abierta vale como su número; quien escribe la clave también la quiere cerrar
    for (const l of raras) {
      const claves = clavesDe(l);
      // la clave es única dentro de un tipo: si nombra fichas abiertas de dos tipos, no se adivina cuál
      const deLaClave = (c) => { const xs = abiertas.filter((p) => p && p.key === c); return xs.length === 1 ? xs[0] : null; };
      const suyas = claves.map((c) => (/^T-\d+$/i.test(c) ? { id: `T-${Number(c.slice(2))}` } : deLaClave(c)));
      // sin la lista, las claves no se pueden buscar (ya se dijo): los números del renglón se cierran igual. Una lista
      // leída y vacía no es eso: la clave no nombra ninguna abierta, y se dice abajo como marca que no se entendió
      if (claves.length && suyas.some((p) => !p) && !leida) { for (const p of suyas) if (p && !ids.includes(p.id)) ids.push(p.id); continue; }
      if (!claves.length || suyas.some((p) => !p)) { notas.push(`una marca que no entendí: «${l.slice(0, 80)}» (la forma es «Cierra: T-12» o «Cierra: T-12, T-13», sola en su renglón, o la clave de una sola ficha abierta en vez del número; en inglés, «Closes: T-12»)`); continue; }
      for (const p of suyas) if (!ids.includes(p.id)) ids.push(p.id);
    }
    if (!ids.length) return { cerradas, notas, fallas };
    const motivo = `entró a main con ${t.pedido ? `el pedido #${t.pedido} ` : ''}(${String(merge).slice(0, 9)})`;
    const pedido = t.pedido;
    for (const id of ids) {
      if (Date.now() >= hasta) {
        notas.push(`${id}: no la cerré (sin tiempo: el cierre tiene ${Math.round(topeMs / 1000)} s en total)`);
        anotar(home, { merge, pedido, id, resultado: 'no-cerrada', motivo: 'sin tiempo' });
        fallas.push({ id, por: 'sin tiempo', yaCerrada: false });
        continue;
      }
      let r;
      try { r = await puerta('pending.close', { id, outcome: 'hecho', reason: motivo }, { home }); } catch (e) { r = { ok: false, reason: 'falla', detail: (e && e.message) || String(e) }; }
      if (r && r.ok) {
        cerradas.push(id);
        anotar(home, { merge, pedido, id, resultado: 'cerrada', motivo });
        // las abiertas que dicen casi lo mismo y el pedido no nombró: puede haberlas resuelto también
        const ficha = abiertas.find((p) => p && p.id === id);
        const parecen = ficha ? PD().similarTo(ficha, abiertas.filter((p) => p && !ids.includes(p.id))).slice(0, 5).map((p) => p.id) : [];
        if (parecen.length) {
          notas.push(`${id}: cerrada; se le parecen y siguen abiertas ${parecen.join(', ')}: si el pedido también las resolvió, cerralas (pending.js close)`);
          anotar(home, { merge, pedido, id, resultado: 'parecidas-abiertas', parecidas: parecen });
        }
        continue;
      }
      const por = `${(r && r.reason) || 'sin respuesta'}${r && r.detail ? `: ${String(r.detail).split('\n')[0]}` : ''}`;
      notas.push(`${id}: no la cerré (${por})`);
      anotar(home, { merge, pedido, id, resultado: 'no-cerrada', motivo: por });
      fallas.push({ id, por, yaCerrada: yaCerrada(r) });
    }
  } catch (e) { notas.push(`las fichas del merge: ${(e && e.message) || e}`); }
  return { cerradas, notas, fallas };
}

module.exports = { MARCA: PR.CLOSES_MARK, TOPE_MS, fichasDe, marcasRaras, textosDelMerge, cerrarDelMerge };
