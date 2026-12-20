'use strict';
/**
 * stale-base.js — la base de una ejecución contra la rama principal (T-545).
 *
 * La base (`baseSha` del marcador) es el commit donde arrancó la ejecución: lo que cambió desde ahí es «lo tocado», y el
 * portón corre las pruebas de eso. Si la ejecución arranca en un puesto que quedó sobre un main viejo, la base queda en
 * ese main, y cuando la rama trae main todo lo que entró en el medio cuenta como tocado. Caso del 5/12: una base 5041
 * commits atrás, 2577 archivos «tocados», 1064 suites y 103 minutos de portón.
 *
 * Dos cosas:
 *   · `alArrancar(repo)`: antes de fijar la base, cuánto está la rama atrás de la principal. Hasta MAX_ATRAS commits de
 *     la principal (contados por su primer padre: los que entraron, no los commits de adentro de cada pedido) no hace
 *     nada. Más atrás, si la rama no tiene trabajo propio (su punta está en la principal), la trae sola con un avance
 *     rápido, que no mezcla nada; con trabajo propio, o si el avance no se puede hacer, frena y da el comando.
 *   · `reanclar(repo, base)`: la base de una ejecución ya empezada pasa a la bifurcación real con la principal. Sólo hacia
 *     adelante (la base vieja es ancestro de la nueva) y sólo a un ancestro de la punta: así deja de contar lo que trajo
 *     main y lo propio de la ejecución, que no está en main, sigue contando.
 *
 * La principal es la del remoto, como la elige la base del portón (coverage-base.js): `origin/HEAD` › `origin/main` ›
 * `main`. No se trae nada de la red: las copias de trabajo comparten las referencias del repo, y la del remoto es la de la
 * última vez que alguna sesión la trajo. Lo que no se puede medir se dice («no medido»), nunca se toma por «al día».
 */
const { spawnSync } = require('child_process');
const { mergeBaseWithOpenMerge } = require('./open-merge-base.js');

// commits de la principal (por su primer padre) que una rama puede tener atrás al arrancar sin que se haga nada: más o
// menos un día de pedidos que entran
const MAX_ATRAS = 50;
const RAMAS = ['origin/HEAD', 'origin/main', 'main'];

function git(repo, args, timeout = 60000) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) return { error: `git no se pudo ejecutar (${r.error.code || r.error.message})` };
  return { status: r.status, out: String(r.stdout || '').trim(), err: String(r.stderr || '').trim().split('\n')[0] };
}

/** La rama principal del remoto: `{ rama, sha }` o `{ motivo }`. */
function principal(repo) {
  for (const rama of RAMAS) {
    const v = git(repo, ['rev-parse', '--verify', '-q', `${rama}^{commit}`]);
    if (v.error) return { motivo: v.error };
    if (v.status === 0 && v.out) return { rama, sha: v.out };
  }
  return { motivo: `no encontré la rama principal (probé ${RAMAS.join(', ')})` };
}

const esAncestro = (repo, a, b) => {
  const r = git(repo, ['merge-base', '--is-ancestor', a, b]);
  if (r.error) return { motivo: r.error };
  if (r.status === 0) return { si: true };
  if (r.status === 1) return { si: false };
  return { motivo: r.err || `git salió ${r.status}` };
};

/** Cuántos commits de la principal (por su primer padre) le faltan a HEAD: `{ atras, rama, sha }` o `{ motivo }`. */
function medir(repo) {
  const p = principal(repo);
  if (p.motivo) return p;
  const c = git(repo, ['rev-list', '--count', '--first-parent', `HEAD..${p.sha}`]);
  if (c.error || c.status !== 0 || !/^\d+$/.test(c.out)) return { motivo: `no pude contar cuánto atrás está la rama (${c.error || c.err || 'sin número'})` };
  return { atras: Number(c.out), rama: p.rama, sha: p.sha };
}

/**
 * Antes de fijar la base de una ejecución nueva. → `{ accion: 'none' | 'fast-forwarded' | 'blocked' | 'unmeasured', texto }`.
 * `fast-forwarded`: la rama avanzó a la principal (sin trabajo propio). `blocked`: la base quedaría vieja, y `texto` dice el comando.
 */
function alArrancar(repo, { max = MAX_ATRAS } = {}) {
  const m = medir(repo);
  if (m.motivo) return { accion: 'unmeasured', texto: `BASE: no medí si la rama está al día con la principal (${m.motivo})` };
  if (m.atras <= max) return { accion: 'none', atras: m.atras };
  const traer = `git -C "${repo}" merge ${m.rama}`;
  const propio = esAncestro(repo, 'HEAD', m.sha);
  if (propio.si) {
    const ff = git(repo, ['merge', '--ff-only', '-q', m.sha], 120000);
    if (!ff.error && ff.status === 0) {
      return { accion: 'fast-forwarded', atras: m.atras, texto: `BASE: la rama estaba ${m.atras} pedidos atrás de ${m.rama} y no tenía trabajo propio: la traje a ${m.sha.slice(0, 12)} (avance rápido) antes de fijar la base` };
    }
    return { accion: 'blocked', atras: m.atras, texto: `La rama está ${m.atras} pedidos atrás de ${m.rama} y no pude traerla sola (${ff.error || ff.err || `git salió ${ff.status}`}). Con esta base, todo lo que entró en el medio contaría como tocado y el portón correría de más. Traela (${traer}) y volvé a correr start.` };
  }
  return { accion: 'blocked', atras: m.atras, texto: `La rama está ${m.atras} pedidos atrás de ${m.rama} y tiene trabajo propio: con esta base, todo lo que entró a ${m.rama} en el medio contaría como tocado y el portón correría de más. Traé la principal (${traer}), resolvé si choca, y volvé a correr start.` };
}

/**
 * La base re-anclada de una ejecución: la bifurcación de HEAD con la principal. → `{ base, desde, rama }` (`igual: true` si
 * ya estaba ahí) o `{ motivo }` si no se puede mover sin perder lo que la ejecución tocó.
 */
function reanclar(repo, baseVieja) {
  const p = principal(repo);
  if (p.motivo) return p;
  const mb = mergeBaseWithOpenMerge(p.sha, (a) => { const r = git(repo, a); return { ok: !r.error && r.status === 0, out: r.out, err: r.error || r.err }; });
  if (mb.error) return { motivo: `no encontré la bifurcación de la rama con ${p.rama} (${mb.error})` };
  // con una mezcla de la principal sin cerrar no se mueve: la de antes contaría lo que trae como tocado, y la de la mezcla
  // no es ancestro de HEAD (un `git merge --abort` la dejaría trabada y la daría vuelta)
  if (mb.enMezcla) return { motivo: `hay una mezcla con ${p.rama} sin cerrar: commiteala (o abortala) y volvé a re-anclar la base` };
  const nueva = mb.sha;
  if (!baseVieja) return { base: nueva, desde: null, rama: p.rama };
  const v = git(repo, ['rev-parse', '--verify', '-q', `${baseVieja}^{commit}`]);
  if (v.error || v.status !== 0) return { motivo: `la base de la ejecución (${String(baseVieja).slice(0, 12)}) no es un commit de este repo` };
  if (v.out === nueva) return { base: nueva, desde: v.out, rama: p.rama, igual: true };
  // sólo hacia adelante: una base que retrocede o salta a otra historia contaría de más o de menos sin que se vea
  const adelante = esAncestro(repo, v.out, nueva);
  if (adelante.motivo) return { motivo: `no pude comparar la base con la bifurcación (${adelante.motivo})` };
  if (!adelante.si) return { motivo: `la bifurcación con ${p.rama} (${nueva.slice(0, 12)}) no está después de la base de la ejecución (${v.out.slice(0, 12)}): moverla haría contar otra cosa, no la dejo` };
  return { base: nueva, desde: v.out, rama: p.rama };
}

module.exports = { alArrancar, reanclar, medir, MAX_ATRAS };
