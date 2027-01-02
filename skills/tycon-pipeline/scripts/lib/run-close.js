#!/usr/bin/env node
'use strict';
/**
 * run-close — cómo termina una ejecución del pipeline (`cierre`) y si cerrarla ahora la deja a medias.
 *
 * Una ejecución está «abierta» si tiene un control registrado en rojo (`marker.checks` que empieza con `red`), pruebas
 * que no corrieron por falta de turno (`sin-turno`), pasos sin correr (`prepare-commit` o alguno de los que exige, directa
 * o indirectamente, en `ORDER_REQUIRES`) o el pase adversarial lanzado sin cerrar (`veredictoPaseAdversarial` no da
 * `paso`). Los controles que el pipeline acepta diciéndolo (`sin-medir`, `sin-acotar`) no la abren: se nombran en el motivo.
 * Con `prepare-commit` como lo único pendiente, el freno pide la firma para cerrarla, no para pasar la historia a
 * revisión o a terminada: eso va alrededor de ese paso.
 *
 * `cierre` es la marca única de cómo terminó: `completa` (no estaba abierta), `abortada` (se cerró abierta), `deuda` (la
 * escribe `marker.js close-as-debt`; la ejecución sigue hasta el commit, y el `clear` del final la conserva) y
 * `abandonada` (la sesión terminó sin `clear`; la marca quien sube la ejecución) y `reemplazada` (`clear --replaced-by
 * <commit>`: su arreglo ya entró a main por otro lado, comprobado por lib/replaced-run.js). `clear` no pisa un `cierre` ya escrito. La vía de una abortada sale del registro de
 * escapes del freno de seguridad: la última línea de esta sesión con `escape: cerrar-la-ejecucion`, posterior al
 * arranque de la ejecución; sin ella, `sin-registro`.
 *
 * Uso desde el freno de seguridad: node run-close.js --gate --session <id> [--command-stdin --shell bash|powershell]
 *   imprime `hay=0|1|?`, `autonomo=0|1`, `abierta=0|1` y `motivo=…`, un renglón por campo. Con el comando por la
 *   entrada, además un `frena=<escape>\t<subcomando>\t<valor>` por cada llamada a marker.js o pipeline.js que, con este
 *   marcador, pide la firma de la persona (lib/marker-command.js las encuentra); cada una va a la ventana de permiso. La
 *   salida de una ejecución perdida (`clear-session <sesión> --lost`, `restore <sesión>`) frena siempre y su renglón
 *   suma `\t<apertura>`: desde cuándo vale la firma de esa ejecución (`-` si no se ve). El rojo esperado de la matriz
 *   suma un `detalle=<huella>` de su lista y su fecha, si están escritas tal cual. La delegación desde la sesión
 *   designada la decide la ventana de permiso. No lee la conversación: ninguna firma sale de ahí.
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');
const { ORDER_REQUIRES, isPending } = require('./steps.js');
const { veredictoPaseAdversarial } = require('./adversarial-verdict.js');
const { stateDir } = require('./state-dir.js');
const { nativeRecord } = require('./path-resolver.js');

// `reemplazada`: abierta, y su arreglo ya entró a main por otro lado (lib/replaced-run.js, `marker.js clear --replaced-by`)
const ESTADOS = ['completa', 'deuda', 'abortada', 'abandonada', 'reemplazada'];
const ACEPTADOS = ['sin-medir', 'sin-acotar'];

/** Los pasos que `prepare-commit` necesita hechos, directa o indirectamente. */
function requeridos(paso = 'prepare-commit', vistos = new Set()) {
  for (const p of ORDER_REQUIRES[paso] || []) {
    if (vistos.has(p)) continue;
    vistos.add(p);
    requeridos(p, vistos);
  }
  return [...vistos];
}

/** `{ rojos, sinMedir, sinTurno, sinCorrer, paseSinCerrar }` del marcador. */
function estado(marker) {
  const m = marker || {};
  const checks = m.checks && typeof m.checks === 'object' ? m.checks : {};
  const rojos = Object.keys(checks).filter((k) => /^red/.test(String(checks[k])));
  const sinMedir = Object.keys(checks).filter((k) => ACEPTADOS.includes(String(checks[k])));
  // las pruebas que no corrieron por falta de turno: no es un rojo, pero tampoco se aceptan; se pueden medir después
  const sinTurno = Object.keys(checks).filter((k) => String(checks[k]) === 'sin-turno');
  const pendientes = (Array.isArray(m.stepsPending) ? m.stepsPending : []).map(String);
  // con modo de trabajo, los requeridos son los del modo (lib/run-mode.js): nunca un paso que el modo no tiene
  const lista = m.workMode && Array.isArray(m.workMode.pasos)
    ? [...new Set((function delModo(p, vistos) { for (const r of require('./run-mode.js').requiresIn(m.workMode.pasos, p)) if (!vistos.includes(r)) { vistos.push(r); delModo(r, vistos); } return vistos; })('prepare-commit', []))]
    : requeridos();
  // con modo, el Arranque abierto (una acción extra de después que frenó) también es sin correr: ningún paso lo pide
  if (m.workMode && !lista.includes('start')) lista.unshift('start');
  // y «Preparar el pull request» mismo: lo que frena al cerrarlo queda en gates.log, no en `checks`
  const sinCorrer = [...lista, 'prepare-commit'].filter((p) => pendientes.includes(p) || isPending(m, p));
  const paseSinCerrar = !!m.adversarial && veredictoPaseAdversarial(m).veredicto !== 'paso';
  // el control de cierre la detuvo y espera la decisión del dueño (lib/autonomy-decision.js): no es un rojo, pero
  // cerrarla sin él tampoco es una salida
  const detenida = m.needs_human === true;
  return { rojos, sinMedir, sinTurno, sinCorrer, paseSinCerrar, detenida };
}

function abierta(e) {
  return e.rojos.length > 0 || (e.sinTurno || []).length > 0 || e.sinCorrer.length > 0 || e.paseSinCerrar;
}

/** El motivo, en llano: qué estaba en rojo, sin correr o sin cerrar. */
function motivoDe(e) {
  const partes = [];
  if (e.rojos.length) partes.push(`en rojo: ${e.rojos.join(', ')}`);
  if ((e.sinTurno || []).length) partes.push(`pruebas sin turno: no se midieron (${e.sinTurno.join(', ')})`);
  if (e.sinCorrer.length) partes.push(`sin correr: ${e.sinCorrer.join(', ')}`);
  if (e.paseSinCerrar) partes.push('el pase adversarial sin cerrar');
  if (e.detenida) partes.push('se detuvo y espera la decisión de una persona');
  if (e.sinMedir.length) partes.push(`aceptado sin medir: ${e.sinMedir.join(', ')}`);
  return partes.join('; ');
}

/** Las líneas del registro de escapes: [] si no hay registro, null si existe y no se puede leer. */
function leerFrenos(home) {
  try {
    return fs.readFileSync(path.join(stateDir(home), 'frenos.jsonl'), 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch (e) { return e && e.code === 'ENOENT' ? [] : null; }
}

/** El escape «cerrar la ejecución» (u otro con nombre) de esta sesión, posterior al arranque, o null. */
function escapeDeCierre(frenos, sid, desde, escape = 'cerrar-la-ejecucion') {
  const inicio = Date.parse(desde || '');
  for (let i = frenos.length - 1; i >= 0; i--) {
    const l = frenos[i];
    if (l.freno !== 'safety-guard' || l.veredicto !== 'escape' || l.escape !== escape || l.sesion !== sid) continue;
    if (Number.isFinite(inicio) && !(Date.parse(l.ts) >= inicio)) continue;
    return l;
  }
  return null;
}

// las vías del registro de escapes por las que se autorizó cerrar: una persona, la delegación en su nombre, o el arnés
// cuando el perfil pone el escape como trámite (automatic-signing.js)
const VIAS_DE_CIERRE = ['persona', 'reenvio', 'ventana', 'delegacion', 'click', 'mensaje', 'automatica'];

/** El `cierre` que deja `clear`. Uno ya escrito (`deuda`) se devuelve tal cual. */
function cierreDe(marker, { sid, home, ahora = new Date().toISOString(), reemplazo = null } = {}) {
  const m = marker || {};
  if (m.cierre && typeof m.cierre === 'object' && ESTADOS.includes(m.cierre.estado)) return m.cierre;
  // su arreglo ya está en main, comprobado (lib/replaced-run.js): no pide el pase ni los pasos que le faltaban
  if (reemplazo && reemplazo.ok) {
    const quedaba = abierta(estado(m)) ? `; quedaba: ${motivoDe(estado(m))}` : '';
    return { estado: 'reemplazada', motivo: `su arreglo entró a main con ${reemplazo.commit} (${path.basename(reemplazo.repo)}: ${reemplazo.archivos.join(', ')})${quedaba}`,
      commit: reemplazo.commit, archivos: reemplazo.archivos, at: ahora };
  }
  const e = estado(m);
  if (!abierta(e)) {
    const motivo = motivoDe(e);
    return { estado: 'completa', ...(motivo ? { motivo } : {}), at: ahora };
  }
  const frenos = leerFrenos(home);
  const l = frenos ? escapeDeCierre(frenos, sid || m.sessionId, m.startedAt) : null;
  const via = l && VIAS_DE_CIERRE.includes(l.via) ? l.via : 'sin-registro';
  const sinVia = frenos ? '; sin constancia de quién autorizó cerrar' : '; el registro de escapes no se pudo leer';
  const motivo = motivoDe(e) + (via === 'sin-registro' ? sinVia : '');
  return { estado: 'abortada', motivo, via, ...(l && l.relevo ? { relevo: l.relevo } : {}), at: ahora };
}

/**
 * Lo que el freno pregunta antes de un comando de `marker.js`: el marcador de la sesión. `hay: '?'` = existe y no se
 * pudo leer (el freno lo trata como abierto: no poder mirar no es estar terminada).
 */
function consulta(sid, home) {
  if (!sid || !/^[\w-]+$/.test(String(sid))) return { hay: false };
  let m;
  try { m = nativeRecord(JSON.parse(fs.readFileSync(path.join(stateDir(home), 'active', `${sid}.json`), 'utf8'))); } catch (err) {
    if (err && err.code === 'ENOENT') return { hay: false };
    return { hay: '?', motivo: `no pude leer el marcador de la sesión (${(err && (err.code || err.message)) || 'error'})` };
  }
  try {
    const e = estado(m);
    // una reemplazada ya terminó: su arreglo está en main
    const cerrada = !!(m.cierre && m.cierre.estado === 'reemplazada');
    // lo único que falta es «Preparar el pull request»
    const soloPreparar = abierta(e) && !abierta({ ...e, sinCorrer: e.sinCorrer.filter((p) => p !== 'prepare-commit') });
    return { hay: true, autonomo: m.autonomous === true, abierta: !cerrada && abierta(e), detenida: !cerrada && !!e.detenida, soloPreparar, motivo: motivoDe(e), desde: m.startedAt };
  } catch (err) {
    return { hay: '?', motivo: `no pude leer el estado del marcador (${err.message})` };
  }
}

module.exports = { ESTADOS, VIAS_DE_CIERRE, requeridos, estado, abierta, motivoDe, leerFrenos, escapeDeCierre, cierreDe, consulta };

if (require.main === module) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  if (!process.argv.includes('--gate')) {
    process.stderr.write('uso: node run-close.js --gate --session <id>\n');
    process.exit(2);
  }
  const sid = arg('--session');
  const una = (v) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ');
  // con el comando por la entrada: las llamadas a marker.js que piden a la persona, ya cruzadas con el marcador
  let pedidas = null;
  if (process.argv.includes('--command-stdin')) {
    // el comando no se pudo leer o el lector falló: se trata como un cierre dudoso (no poder mirar no es poder pasar)
    // frena aunque no haya ejecución o esté en verde: el comando no leído puede traer cualquier escape
    const dudoso = (porque) => [{ l: { sub: null, args: [{ texto: porque, literal: true }] }, esc: 'cerrar la ejecución', siempre: true }];
    try {
      const { llamadas, escapeDe, salidaPerdida } = require('./marker-command.js');
      const or = require('./open-runs.js');
      const cmd = fs.readFileSync(0, 'utf8');
      const todas = llamadas(cmd, { shell: arg('--shell') === 'powershell' ? 'powershell' : 'bash' });
      // la salida de una ejecución perdida: la firma es de la ejecución que abrió esa apertura. La busca la misma regla
      // que marker.js (open-runs.js `aperturaParaSalida`): al restaurar, también la copia podada y el restore a medias.
      // Sin `startedAt` en la podada, la hora es su último toque, y va con «antes de». El restore a medias o terminado se
      // busca en la sesión que el restore escribe: la de `--for-session`, si la trae. Uno terminado no hace nada: no se firma
      const aperturaDe = (s, modo, propia) => or.aperturaParaSalida(s, { modo, cwd: process.cwd(), estado: stateDir(), propia });
      // `clear --replaced-by <commit>`: si el arreglo ya está en main, la ejecución se cierra sin firma. Acá se comprueba
      // sin traer main; el guion lo vuelve a comprobar después de traerlo
      const reemplazo = (l) => {
        if (l.sub !== 'clear') return false;
        const rr = require('./replaced-run.js');
        const sha = rr.shaDe(l.args);
        if (!sha) return false;
        let m = null;
        try { m = nativeRecord(JSON.parse(fs.readFileSync(path.join(stateDir(), 'active', `${sid}.json`), 'utf8'))); } catch (_) { return false; }
        // una detenida espera la decisión del dueño: la cierra él
        if (m && m.needs_human === true) return false;
        return rr.comprobar({ marker: m, sha }).ok;
      };
      // `clear-session <sesión>` cierra la ejecución de la sesión nombrada: la de otra se mide con su marcador
      // (`objetivo`). Una sesión que no se ve tal cual puede ser cualquiera: pide siempre
      const deLaSesion = (l, esc) => {
        if (!esc || l.sub !== 'clear-session') return { l, esc };
        const v = l.args && l.args[0];
        if (!v || !v.literal || !/^[\w-]+$/.test(v.texto)) return { l, esc, siempre: true };
        return v.texto.toLowerCase() === String(sid || '').toLowerCase() ? { l, esc } : { l, esc, objetivo: v.texto };
      };
      pedidas = todas.map((l) => {
        const s = salidaPerdida(l);
        if (!s && reemplazo(l)) return { l, esc: null };
        if (!s) return deLaSesion(l, escapeDe(l, sid, cmd));
        const ap = s.sesion ? aperturaDe(s.sesion, l.sub === 'restore' ? 'restore' : 'lost', s.destino || sid) : null;
        if (ap && ap.deDonde === 'terminado') return { l, esc: null };
        const desde = ap && ap.ts ? `${ap.antes ? 'antes de ' : ''}${ap.ts}` : '-';
        return { l, esc: 'cerrar la ejecución', siempre: true, perdida: true, desde };
      }).filter((x) => x.esc);
    } catch (e) {
      pedidas = dudoso(`no pude leer el comando: ${e.message}`);
    }
    if (!pedidas.length) { process.stdout.write('hay=0\n'); process.exit(0); }
  }
  let r;
  try { r = consulta(sid); } catch (e) { r = { hay: '?', motivo: `no pude consultar la ejecución (${e.message})` }; }
  const hay = r.hay === '?' ? '?' : r.hay ? 1 : 0;
  // una detenida que espera la decisión del dueño cuenta como abierta para cerrarla: la firma es suya
  const abiertaODetenida = !!(r.abierta || r.detenida);
  process.stdout.write(`hay=${hay}\nautonomo=${r.autonomo ? 1 : 0}\nabierta=${abiertaODetenida ? 1 : 0}\nmotivo=${una(r.motivo)}\n`);
  // un marcador que existe y no se puede leer se trata como abierto y con el modo autónomo prendido. Declarar un control
  // a mano o dar por corridos los revisores frena con la ejecución en verde también: el escape es el verde, no el rojo
  for (const pedida of pedidas || []) {
    const { l, esc, siempre, perdida, desde, objetivo } = pedida;
    // la ejecución de otra sesión, con su propio marcador; la propia, con la de esta sesión
    let rr = r;
    if (objetivo) { try { rr = consulta(objetivo); } catch (e) { rr = { hay: '?' }; } }
    const hayDe = rr.hay === '?' ? '?' : rr.hay ? 1 : 0;
    // pasar la historia a revisión con sólo «Preparar el pull request» pendiente no es cerrarla
    const abiertaDe = !!((rr.abierta && !(rr.soloPreparar && l.sub === 'update-story-status')) || rr.detenida);
    // la salida de una ejecución perdida: además, desde cuándo vale la firma (nunca vacía: el freno parte el renglón por
    // tabuladores y dos seguidos se juntan)
    if (perdida) {
      process.stdout.write(`frena=${esc}\t${una(l.sub || '?')}\t${una(l.args[0] ? l.args[0].texto : '') || '-'}\t${una(desde)}\n`);
      continue;
    }
    // apagar el pase adversarial pide la firma siempre, también sin ejecución: `pipeline.js start` la crea. Un comando
    // que no se pudo leer, también
    // los mutantes y la revisión de la historia por un `--env-file`, también: se piden como su variable
    const deArchivo = esc === 'TYCON_MUTATION_CHECK' || esc === 'TYCON_STORY_REVIEW';
    if (hayDe === 0 && esc !== 'no-deep-review' && !deArchivo && !siempre) continue;
    // cerrar como deuda, el rojo esperado de la matriz, declarar un control a mano y dar por corridos los revisores piden
    // la firma siempre que haya una ejecución: no dependen de cómo esté (renovar la fecha del rojo esperado se hace con la
    // ejecución en verde)
    const aplica = siempre || deArchivo || esc === 'cerrar como deuda' || esc === 'rojo esperado de la matriz' || esc === 'force-manual' || esc === 'trust-ran' || esc === 'no-deep-review' ? true
      : esc === 'set-autonomous' ? hayDe === '?' || rr.autonomo : hayDe === '?' || abiertaDe;
    if (!aplica) continue;
    process.stdout.write(`frena=${esc}\t${una(l.sub || '?')}\t${una(l.args[0] ? l.args[0].texto : '')}\n`);
    // la huella de la lista y la fecha que va a mostrar la ventana: el freno la anota con la constancia
    if (esc === 'rojo esperado de la matriz') {
      const detalle = require('./marker-command.js').detalleDeLaLlamada(l);
      if (detalle) process.stdout.write(`detalle=${detalle}\n`);
    }
  }
}
