'use strict';
// exemptions.js — las exenciones que se agregan a una historia y su constancia en el repo.
//
// Una exención (`dod_runtime_exempt`, `advisors_exempt`) saltea un chequeo del cierre. Agregarla la decide el dueño con su
// firma sobre la historia: el gancho del encabezado (on-frontmatter-write.js) la pide antes de escribir y, con ella, anota
// un renglón en `<repo>/.tycon/exemptions.jsonl`, que viaja con el commit. El portón del commit (on-pre-commit.js) y el
// de CI (scripts/ci/tycon-ci-gate.js) leen ese archivo sólo cuando lo que se commitea agrega una exención a una historia:
// sin su renglón frenan, se haya escrito por donde se haya escrito (la herramienta de edición, la consola, un parche). Una
// exención que ya estaba no pide nada.
//
// Las firmas nuevas van una por archivo a `.tycon/exemptions/` (T-515); el archivo viejo se sigue leyendo. Los escribe sólo
// `anotar`; los frenos de escritura los cuentan como una constancia que no se escribe a mano
// (lib/story-gate.js `signedRecordKind`).
const fs = require('fs');
const path = require('path');

const RUTA = '.tycon/exemptions.jsonl';

// Las exenciones, cada una con qué saltea y cuál es el camino normal.
const EXENCIONES = [
  { campo: 'dod_runtime_exempt', saltea: 'la exime de la prueba en vivo',
    camino: ['El camino normal es correr la prueba en vivo; si la historia no se puede terminar, dejarla como deuda', '(marker.js close-as-debt).'] },
  { campo: 'advisors_exempt', saltea: 'la exime de los revisores',
    camino: ['El camino normal es correr los revisores de la historia en su ejecución del pipeline.'] },
];

// El encabezado como lo lee el portón de CI, sin la marca de orden de bytes: desde las rayas del comienzo, con lo que
// tengan después en su renglón, hasta el primer renglón que empieza con rayas. null si no hay.
function encabezadoAncho(c) {
  const t = String(c || '').replace(/^﻿/, '');
  if (!t.startsWith('---')) return null;
  const fin = t.indexOf('\n---', 3);
  return fin === -1 ? null : t.slice(3, fin);
}
const esHistoriaAncha = (c) => { const fm = encabezadoAncho(c); return fm !== null && /^\s*(?:story|status)\s*:/m.test(fm); };

// Los lectores que conceden una exención: el más ancho (en cualquier renglón, con sangría o comillas), el del freno del
// commit (en cualquier renglón, sin sangría ni comillas) y los del portón de CI y pipeline.js (en el encabezado). Sólo en
// una historia: un archivo que no lo es no concede nada.
function lectoresDe(campo) {
  const ancho = new RegExp(`^\\s*${campo}:\\s*["']?true\\b`, 'm');
  const estrecho = new RegExp(`^${campo}:\\s*true\\b`, 'm');
  return [(c) => ancho.test(c), (c) => estrecho.test(c), (c) => ancho.test(encabezadoAncho(c) || '')];
}

/** El `story:` del encabezado, sin comillas ni comentario, o null. */
function idDe(texto) {
  const m = /^\s*story\s*:\s*["']?([^"'\s#]+)/m.exec(encabezadoAncho(texto) || '');
  return m ? m[1] : null;
}

// Nueva: algún lector la ve en lo que queda escrito y no la veía antes. «Ya estaba» cuenta sólo si ese mismo lector la
// concedía en una historia con el mismo `story:`: un archivo exento que pasa a ser otra historia no le pasa su exención
function esExencionNueva(campo, viejo, nuevo) {
  if (!esHistoriaAncha(nuevo)) return false;
  const antesEraEsta = !!viejo && esHistoriaAncha(viejo) && idDe(viejo) === idDe(nuevo);
  return lectoresDe(campo).some((ve) => ve(nuevo) && !(antesEraEsta && ve(viejo)));
}

/** Los campos de las exenciones que `nuevo` agrega respecto de `viejo` (null o '' si la historia es nueva). */
const nuevas = (viejo, nuevo) => EXENCIONES.filter((ex) => esExencionNueva(ex.campo, viejo, nuevo)).map((ex) => ex.campo);

/**
 * ¿El texto del archivo de constancias trae la de `campo` para la historia `story` en el archivo `archivo` (ruta desde
 * la raíz del repo, con `/`)? Las dos cosas: un número de historia se repite entre archivos. Un renglón ilegible no cuenta.
 */
function tieneConstancia(texto, story, campo, archivo) {
  return String(texto || '').split('\n').some((l) => {
    try {
      const r = JSON.parse(l);
      return !!r && String(r.story) === String(story) && r.campo === campo && r.archivo === archivo;
    } catch { return false; }
  });
}

/**
 * Los campos de las exenciones que `nuevo` agrega a la historia del archivo `archivo` y no tienen su constancia. `viejo`
 * es lo que había antes en ese archivo (o en el de origen, si se renombró). `leer()` devuelve el texto del archivo de
 * constancias tal como se commitea, y se llama sólo si hay alguna exención nueva: lo demás no lee nada. Sin poder leerlo,
 * o sin `story:` en la historia, ninguna tiene constancia.
 */
function faltan({ viejo, nuevo, archivo, leer }) {
  const campos = nuevas(viejo, nuevo);
  if (!campos.length) return [];
  const story = idDe(nuevo);
  let texto = '';
  try { texto = leer() || ''; } catch { texto = ''; }
  return campos.filter((c) => !story || !tieneConstancia(texto, story, c, archivo));
}

/** ¿El texto nombra alguna exención? Para no leer lo de antes de una historia que no la trae. */
const nombraExencion = (texto) => EXENCIONES.some((ex) => new RegExp(`${ex.campo}\\s*["']?\\s*:`).test(String(texto || '')));

/** El texto que dice qué falta, para los dos portones: la exención, la historia y cómo se firma. */
function mensajeDeFalta(campos, story) {
  return `agrega ${campos.map((c) => `\`${c}\``).join(' y ')} y \`${RUTA}\` no trae su constancia para la historia ${story || '(sin `story:`)'}. `
    + 'Eximir una historia lo decide la persona: con su firma de la exención sobre la historia, el arnés anota la constancia '
    + 'al escribirla, y se commitea con ella.';
}

/**
 * Anota la constancia de `campo` para la historia en el repo `repoRoot`. Lanza si no puede escribirla. `aprobacion` (de
 * la firma de la persona): la línea lleva el registro del cuadro (scripts/lib/signed-record-approval.js), que la CI pide;
 * sin ella, o sin la biblioteca al lado, va sin cuadro y lo dice.
 */
function anotar(repoRoot, { story, campo, archivo, via, sesion, ts = new Date().toISOString(), aprobacion = null, avisar = (t) => process.stderr.write(t) }) {
  const f = path.join(repoRoot, RUTA);
  let linea = { story: String(story), campo, archivo, via, sesion, ts };
  let sra = null;
  try { sra = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signed-record-approval.js')); } catch (_) { sra = null; }
  if (sra && aprobacion) linea = sra.conCuadro(linea, aprobacion);
  else if (sra) avisar(`⚠️ la constancia de ${campo} para la historia ${story} ${sra.SIN_CUADRO}\n`);
  // firmada de nuevo con el cuadro: reemplaza la del pedido que no lo traía, en vez de sumar otra (T-464)
  const mismo = (o) => String(o.story) === String(story) && o.campo === campo && o.archivo === archivo;
  if (sra && aprobacion && fs.existsSync(f) && require('./signed-record-resign.js').firmarDeNuevo({ archivo: f, linea: JSON.stringify(linea), mismo, avisar })) return;
  // cada firma nueva, en su propio archivo de `.tycon/exemptions/`: dos ramas que firman a la vez no chocan (T-515)
  carpetaDeFirmas().escribir(repoRoot, RUTA, linea, { reemplaza: sra && aprobacion ? (o) => mismo(o) && !o.cuadro : null });
}

// La llave del dev (decisión 341): el renglón de la configuración del repo que afloja un control, firmado por el dev con
// su click sobre ese archivo. Va a la misma carpeta, sin `story`: ninguna exención lo lee como suyo, los frenos de
// escritura ya no lo dejan escribir a mano, y el portón de CI lo junta con lo que el pedido afloja (`decidio: click`)
const CAMPO_DE_LA_LLAVE = 'aflojar-el-repo';
function anotarAflojado(repoRoot, { archivo, clave, valor, via, sesion, ts = new Date().toISOString(), aprobacion = null, deLaOrg = null, avisar = (t) => process.stderr.write(t) }) {
  // `de_la_organizacion`: lo que la organización pedía siempre y este renglón apaga en el repo (decisión 354)
  let linea = { campo: CAMPO_DE_LA_LLAVE, archivo, clave, valor: String(valor), via, sesion, ts, ...(deLaOrg ? { de_la_organizacion: deLaOrg } : {}) };
  let sra = null;
  let porQue = '';
  try { sra = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signed-record-approval.js')); } catch (e) { sra = null; porQue = (e && e.message) || String(e); }
  if (sra && aprobacion) linea = sra.conCuadro(linea, aprobacion);
  else if (sra) avisar(`⚠️ la constancia de ${clave} en ${archivo} ${sra.SIN_CUADRO}\n`);
  // sin el lector del cuadro la constancia va sin él, y la CI la lee como escrita fuera del asistente: se dice
  else avisar(`⚠️ la constancia de ${clave} en ${archivo} va sin el cuadro del dev: no pude cargar su lector (${porQue}); la CI la va a leer como escrita fuera del asistente\n`);
  carpetaDeFirmas().escribir(repoRoot, RUTA, linea);
}

// un archivo por firma, al lado (lib/signed-record-folder.js)
const carpetaDeFirmas = () => require('./signed-record-folder.js');

/** El texto de las constancias en el disco de `repoRoot`: el archivo viejo y cada firma de la carpeta. */
const leerConstancias = (repoRoot) => carpetaDeFirmas().leer(repoRoot, RUTA);

module.exports = { RUTA, CAMPO_DE_LA_LLAVE, anotarAflojado, leerConstancias,EXENCIONES, encabezadoAncho, esHistoriaAncha, lectoresDe, esExencionNueva, nuevas, idDe, tieneConstancia, faltan, nombraExencion, mensajeDeFalta, anotar };
