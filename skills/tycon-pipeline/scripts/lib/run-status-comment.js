'use strict';
/**
 * run-status-comment.js — el texto del comentario vivo de una ejecución, en el pedido de cambio y en la tarjeta (T-521).
 *
 * Un solo comentario por destino, que se edita en el lugar (nunca uno por paso): los pasos de la ejecución con su
 * estado, el estado de cada criterio (cumple / falta / verificar a mano) y dónde ver el detalle. Quien aprueba el pedido
 * ve ahí la matriz por criterio sin entrar al sitio.
 *
 * Este módulo es PURO: arma el texto. Quién lo escribe en cada plataforma lo decide el conector
 * (`change-request.status-comment` y `work-item.status-comment`, scripts/lib/platform/contract.js); cuándo, el
 * escritor (status-comment-writer.js). El texto lleva una marca oculta con la clave de la ejecución, con que el conector
 * encuentra su comentario para editarlo.
 *
 * Privacidad: el texto de un criterio va sólo si la historia vive en el mismo repo que el pedido; si no (historia en un
 * repo privado, pedido en uno público), van el número del criterio y su estado.
 *
 * La pantalla antes y después (T-522). Quien aprueba un cambio de interfaz tiene que ver la pantalla sin bajar la rama:
 * con `screens`, el comentario suma una tabla «Pantalla | Antes | Después», una fila por pantalla, con la imagen de
 * `main` y la de la rama. Lo que falta se dice («no medido (motivo)», «pantalla nueva»), nunca un hueco. Sólo se dibuja
 * una dirección https: la imagen se carga sola al abrir el pedido. Sin pantallas, el texto es el de siempre.
 * Diseño de lo que alimenta la tabla (pendiente, run-status-comment-screens.test.js T8 y T9):
 *   - después: las capturas del portón de navegador de la historia (`<clave>-captures-<ts>/captures.json`, selladas);
 *   - antes: el mismo portón, con los mismos specs, contra `main` en una copia aparte; una captura que en `main` no
 *     existe es «pantalla nueva»; un spec que en `main` no corre, «no medido» con su motivo;
 *   - la dirección de cada imagen la da el conector de la plataforma del pedido (una operación nueva de la capa de
 *     plataforma, que lleva la firma del dueño): el núcleo no sabe dónde vive una imagen en cada plataforma.
 */
const crypto = require('crypto');

const path = require('path');

const TOPE = 60000; // la plataforma más chica corta un comentario en 65 536 caracteres; queda margen para el pie

// La marca oculta de una ejecución vive en el contrato: la arma el núcleo y la busca el conector
const { statusMarker } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'platform', 'contract.js'));

/** El estado de un criterio desde el veredicto de la matriz (runtime-matrix.js). */
function criterionState(verdict) {
  if (verdict === 'RUNTIME' || verdict === 'COVERED-NIGHTLY') return 'cumple';
  if (verdict === 'NOT-VERIFIABLE' || verdict === 'WAIVED-USER') return 'verificar a mano';
  return 'falta';
}

const unaLinea = (t, max = 160) => {
  // la barra invertida primero: si no, una del texto se comería el escape de la barra vertical que sigue
  const s = String(t == null ? '' : t).replace(/\s+/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** Una celda de la tabla de pantallas: la imagen, o lo que falta dicho en palabras. */
function screenCell(lado, nombre, cual) {
  if (!lado || typeof lado !== 'object') return 'no medido';
  if (lado.isNew) return 'pantalla nueva';
  if (typeof lado.url === 'string' && lado.url) {
    // sólo https y sin lo que cierre la imagen o la celda antes de tiempo
    if (!/^https:\/\/[^\s()<>|]+$/.test(lado.url)) return 'no medido (la dirección de la imagen no es https)';
    const alt = String(nombre).replace(/[[\]()|\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    return `![${cual}: ${alt}](${lado.url})`;
  }
  return lado.unmeasured ? `no medido (${unaLinea(lado.unmeasured)})` : 'no medido';
}

/** Una fila de la tabla de pantallas. */
function screenRow(s) {
  const nombre = unaLinea(s.name || 'sin nombre', 80);
  return `| ${nombre} | ${screenCell(s.before, s.name || 'sin nombre', 'antes')} | ${screenCell(s.after, s.name || 'sin nombre', 'después')} |`;
}

/**
 * El texto del comentario.
 *   key        la clave de la ejecución (el nombre de su carpeta)
 *   storyId    la historia
 *   steps      [{ text }] los renglones de la ejecución (run-lines.js `lines`), o [] si no hay
 *   matrix     { acs, perAc: { n: { verdict } }, acTexts?: { n: texto } } · { unmeasured: '<motivo>' } · null
 *   criteriaText  true si el texto de cada criterio puede ir (historia y pedido en el mismo repo)
 *   siteUrl    la dirección del sitio de la organización, o null
 *   final      un renglón final (el de `marker.js clear`), o null
 *   now        la hora del armado (Date o ISO)
 *   screens    [{ name, before, after }] las pantallas del cambio; cada lado es { url } · { isNew: true } ·
 *              { unmeasured: '<motivo>' } · null. Sin pantallas, no hay sección.
 * → { text, hash }. `hash` no cuenta la hora: dos armados iguales en distinto momento no piden editar.
 */
function build({ key, storyId, steps = [], matrix = null, criteriaText = false, siteUrl = null, final = null, now = new Date(), screens = [] } = {}) {
  const cuerpo = [];
  cuerpo.push(statusMarker(key));
  cuerpo.push(`### Ejecución de la historia ${unaLinea(storyId, 40)}`);
  cuerpo.push('');
  cuerpo.push('**Pasos**');
  if (steps.length) for (const s of steps) cuerpo.push(`- ${unaLinea(s && s.text, 300)}`);
  else cuerpo.push('- pasos: no medidos');
  cuerpo.push('');

  const filas = [];
  let resumen;
  if (matrix && Array.isArray(matrix.acs) && matrix.perAc) {
    const cuenta = { cumple: 0, falta: 0, 'verificar a mano': 0 };
    for (const n of matrix.acs) {
      const estado = criterionState(matrix.perAc[n] && matrix.perAc[n].verdict);
      cuenta[estado] += 1;
      const texto = criteriaText && matrix.acTexts && matrix.acTexts[n] ? ` ${unaLinea(matrix.acTexts[n])}` : '';
      filas.push({ estado, linea: `| ${n}${texto} | ${estado} |` });
    }
    resumen = `**Criterios**: ${cuenta.cumple} cumplen · ${cuenta.falta} faltan · ${cuenta['verificar a mano']} para verificar a mano`;
  } else {
    resumen = `**Criterios**: matriz no medida${matrix && matrix.unmeasured ? ` (${unaLinea(matrix.unmeasured)})` : ''}`;
  }
  cuerpo.push(resumen);

  const pie = [];
  pie.push('');
  pie.push(siteUrl ? `**Detalle**: en el sitio, pestaña Ejecuciones (${String(siteUrl).replace(/\/+$/, '')}/corridas).` : '**Detalle**: no publicado en el sitio.');
  if (final) pie.push(`**Cierre**: ${unaLinea(final, 400)}`);

  let tabla = filas.length ? ['', '| Criterio | Estado |', '|---|---|', ...filas.map((f) => f.linea)] : [];
  const filasPantalla = (Array.isArray(screens) ? screens : []).filter((s) => s && typeof s === 'object').map(screenRow);
  const encabezadoPantalla = ['', '**Pantalla: antes y después**', '', '| Pantalla | Antes | Después |', '|---|---|---|'];
  let pantalla = filasPantalla.length ? [...encabezadoPantalla, ...filasPantalla] : [];
  const largo = () => [...cuerpo, ...tabla, ...pantalla, ...pie].join('\n').length;
  // con muchas pantallas, se cortan primero las últimas: los criterios que faltan pesan más que una imagen
  if (largo() > TOPE && filasPantalla.length) {
    let n = filasPantalla.length;
    const conCorte = () => [...encabezadoPantalla, ...filasPantalla.slice(0, n), `| (${filasPantalla.length - n} pantallas más, sin mostrar por tamaño) | | |`];
    pantalla = conCorte();
    while (largo() > TOPE && n > 0) { n -= 1; pantalla = conCorte(); }
  }
  // con muchos criterios, primero se cortan los que cumplen: lo que falta es lo que el que aprueba tiene que ver
  if (largo() > TOPE) {
    const sinCumple = filas.filter((f) => f.estado !== 'cumple');
    const cortadas = filas.length - sinCumple.length;
    tabla = ['', '| Criterio | Estado |', '|---|---|', ...sinCumple.map((f) => f.linea), `| (${cortadas} que cumplen, sin listar por tamaño) | cumple |`];
    while (largo() > TOPE && tabla.length > 4) tabla.splice(tabla.length - 2, 1);
  }
  const sinHora = [...cuerpo, ...tabla, ...pantalla, ...pie].join('\n');
  const hash = crypto.createHash('sha256').update(sinHora).digest('hex');
  const hora = new Date(now).toISOString().slice(11, 16);
  return { text: `${sinHora}\n\n_Se actualiza solo; última vez ${hora} (UTC)._\n`, hash };
}

module.exports = { build, statusMarker, criterionState, TOPE };
