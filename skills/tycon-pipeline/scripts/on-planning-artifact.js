#!/usr/bin/env node
/**
 * on-planning-artifact.js — Reglas 12.1 y 12.4 de workflow-orchestration.md, al escribir en specs/planning-artifacts/.
 *
 * Regla 12.1 (aviso): todo artefacto de planning nuevo o reescrito sobre dominio ya cubierto por un artefacto APROBADO
 * declara `reconciles:`/`supersedes_in:` en frontmatter. La regla vivía sólo en la guía, invisible en el momento del
 * Write. Caso: un UX spec escrito ignorando el catálogo de pantallas aprobado por el cliente; el drift es invisible hasta
 * varias stories después. Mira los nombres tipo spec/mapa/architecture/PRD; el overlap de dominio es juicio, no regex,
 * así que sólo avisa.
 *
 * Regla 12.4 (los controles de planificación sin BMAD, historia 8.324):
 *   - un PRD con `estado: aprobado` (o `status: approved`) sin la validación de otro agente FRENA: pide
 *     `validacion: <informe en el repo>` con `validado_por:` distinto de `escrito_por:` del PRD, o un informe de BMAD
 *     (`validationTarget:`) sobre ese PRD;
 *   - cualquier `.md` de la carpeta sin `metodo:` o sin `proceso:` en su cabecera recibe un aviso.
 * Mira también las subcarpetas y, en un repo con BMAD 7 (`_bmad/config.toml`), su carpeta de salida (`_bmad-output`, o
 * la que diga `core.output_folder` en la última capa de su configuración): la 7 escribe cada documento en la suya
 * (`prd-x/prd-x.md`; el de una épica, dentro del `tickets/` de su iniciativa). Sus tickets (historias, planes,
 * retrospectivas) no son planificación y quedan afuera. Un documento de BMAD 7 se reconoce por `template:` (un PRD, por `template: prd`, aunque el nombre no lo
 * diga), y `template:` cuenta como método, como `stepsCompleted:` de BMAD 6. Su `status: final` es «documento
 * terminado», no aprobado por otro: aprobar sigue siendo `estado: aprobado`, y el informe de validación que deja la 7
 * (sin cabecera, del mismo agente) no vale por sí solo.
 * Silencioso en todo lo demás. Casos: tests/planning-controls.test.js.
 */

const fs = require('fs');
const path = require('path');
if (require.main === module) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

// Tipos de artefacto que la Regla 12.1 cubre (heurística por nombre/contenido).
const ARTIFACT_NAME_RE = /(ux|design|navigation|architecture|arquitectura|prd|catalogo|catálogo|pantallas|spec)/i;

/**
 * El valor de una clave que decide, en su forma estricta: en el mismo renglón, no vacío; sin comillas, o entre comillas
 * sin barra invertida (entre comillas dobles YAML lee los escapes: «"\x61probado"» es «aprobado»), con un comentario
 * ` # …` sólo después. Sin comillas, nada que YAML lea como otra cosa (llaves, corchetes, anclas, alias, etiquetas,
 * bloques, un ítem de lista, un «: »). Null si no es esa forma.
 */
function valorEstricto(resto) {
  const r = String(resto).trim();
  let m = /^"([^"\\]*)"(?:\s+#.*)?$/.exec(r);
  if (m) return m[1].trim() || null;
  m = /^'([^']*)'(?:\s+#.*)?$/.exec(r);
  if (m) return m[1].trim() || null;
  if (/^["']/.test(r)) return null;
  const v = r.replace(/\s+#.*$/, '').trim();
  if (!v || /^[[\]{}&*!|>%@`?,#]/.test(v) || /^-(\s|$)/.test(v) || /:(\s|$)/.test(v)) return null;
  return v;
}

/**
 * Un autor (`escrito_por`, `validado_por`) es un nombre: empieza con una letra y sigue con letras, números, «-», «_»,
 * «.» y espacios. No una palabra que YAML lee como otra cosa (true, no, off, null…): con ella, dos autores distintos
 * para el texto pueden ser el mismo para YAML.
 */
function nombreDeAutor(v) {
  return /^\p{L}[\p{L}\p{N}\-_. ]*$/u.test(v) && !/^(?:true|false|yes|no|on|off|null|y|n)$/i.test(v.trim());
}

// Lo que la cabecera no admite: un carácter de control (también NEL), uno de formato (ancho cero, BOM en medio) o un
// separador de renglón o de párrafo de Unicode. El tabulador y el fin de renglón (\n, \r\n) se sacan antes de mirar
const CARACTER_RARO = new RegExp(`[\\p{Cc}\\p{Cf}${String.fromCharCode(0x2028, 0x2029)}]`, 'u');

/**
 * Lo que se lee de una cabecera: claves de primer nivel, con su valor sin comillas. Sin cabecera, {}. Un BOM al
 * comienzo no es parte de la cabecera.
 *
 * Las claves que deciden (`SENSIBLES`) se leen sólo en su forma estricta: un renglón sin sangría, `clave: valor`, el
 * valor como dice `valorEstricto`. Cualquier otra aparición de su nombre como clave (con sangría, entre comillas, con
 * otras mayúsculas, con el valor en otro renglón, dentro de llaves, como clave compleja «?», repetida) y una clave
 * entre comillas dobles con escapes van a `ilegibles`, y también una clave que decide seguida de un renglón con
 * sangría (YAML lo pega a su valor). En cualquier renglón, un ancla, un alias, una etiqueta o una clave explícita
 * también: quien decide con ellas falla cerrado. Los demás renglones no se juzgan.
 */
function cabeceraDe(texto) {
  const fm = (String(texto || '').replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1];
  const out = {};
  Object.defineProperty(out, 'tieneCabecera', { value: fm !== undefined, enumerable: false });
  Object.defineProperty(out, 'repetidas', { value: new Set(), enumerable: false });
  Object.defineProperty(out, 'ilegibles', { value: new Set(), enumerable: false });
  if (!fm) return out;
  if (CARACTER_RARO.test(fm.replace(/\r\n/g, '\n').replace(/[\t\n]/g, ''))) out.ilegibles.add('un carácter de control o un salto de renglón raro');
  const lineas = fm.split(/\r?\n/);
  const aparece = SENSIBLES.map((k) => [k, new RegExp(`(?:^|[^\\w-])["']?${k}["']?\\s*:|\\?\\s*["']?${k}(?![\\w-])`, 'i')]);
  // Lo que puede armar una clave que el texto no muestra: un alias usado como clave (`*k :`), la clave de mezcla
  // (`<<`), que trae las claves de otro mapa, y una clave explícita (`? `). Se miran en el lugar de una clave: al comienzo
  // del renglón (después de la sangría y de los `- `), después de `{` o `,`, o de `? `, aunque haya antes un ancla o una
  // etiqueta. Un ancla, un alias como valor o una etiqueta solos no arman ninguna: `R&D`, `**Redis**` o `docs/*.md` no
  // frenan. Lo que va entre comillas y los comentarios no cuentan
  const LUGAR_DE_CLAVE = '(?:^\\s*(?:-\\s+)*|[{,]\\s*|\\?\\s+)(?:[&!][^\\s,{}\\[\\]]*\\s+)*';
  const ARMA_UNA_CLAVE = new RegExp(`${LUGAR_DE_CLAVE}(?:\\*[^\\s,{}\\[\\]]+\\s*:(?:\\s|$)|<<\\s*:)|^\\s*(?:-\\s+)*\\?(?:\\s|$)`);
  for (const l of lineas) {
    if (/^\s*#/.test(l)) continue;
    const s = l.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""').replace(/(^|\s)#.*$/, '');
    if (ARMA_UNA_CLAVE.test(s)) out.ilegibles.add('un alias como clave, la clave de mezcla «<<» o una clave explícita («?»)');
  }
  // Si la cabecera empieza con una clave en la columna 0, es un mapa en bloque y una clave con sangría está anidada: no
  // es de arriba (salvo por `<<` o `?`, que frenan). Si empieza con sangría o con `{`, una clave con sangría puede ser de
  // arriba
  const primera = lineas.find((l) => l.trim() && !/^\s*#/.test(l)) || '';
  const raizEnBloque = /^[A-Za-z_][\w.-]*\s*:(?:\s|$)/.test(primera);
  const vistas = new Set();
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (/^\s*#/.test(l)) continue;
    const e = /^([A-Za-z_][\w-]*):[ \t]+(\S.*)$/.exec(l);
    if (e && SENSIBLES.includes(e[1])) {
      // si el próximo renglón con algo (salteando vacíos y comentarios) tiene sangría, YAML lo pega a este valor
      let j = i + 1;
      while (j < lineas.length && (!lineas[j].trim() || /^\s*#/.test(lineas[j]))) j++;
      if (j < lineas.length && /^\s/.test(lineas[j])) out.ilegibles.add(e[1]);
      const v = valorEstricto(e[2]);
      if (vistas.has(e[1])) { out.repetidas.add(e[1]); out.ilegibles.add(e[1]); }
      if (v === null || ((e[1] === 'escrito_por' || e[1] === 'validado_por') && !nombreDeAutor(v))) out.ilegibles.add(e[1]);
      vistas.add(e[1]);
      if (v !== null && !(e[1] in out)) out[e[1]] = v;
      continue;
    }
    if (!(raizEnBloque && /^\s/.test(l))) for (const [k, re] of aparece) if (re.test(l)) out.ilegibles.add(k);
    if (/"[^"]*\\[^"]*"\s*:/.test(l)) out.ilegibles.add('una clave entre comillas con escapes');
    // las demás claves de primer nivel (método, proceso, título…), sin juzgarlas
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(l);
    if (!m || SENSIBLES.some((k) => k.toLowerCase() === m[1].toLowerCase()) || m[1] in out) continue;
    // una lista en bloque (`clave:` y debajo `  - a`, `  - b`): sus elementos, unidos por «, »
    if (!m[2].replace(/\s+#.*$/, '').trim()) {
      const items = [];
      while (i + 1 < lineas.length && /^\s+-\s*/.test(lineas[i + 1])) items.push(lineas[++i].replace(/^\s+-\s*/, '').replace(/\s+#.*$/, '').trim());
      if (items.length) { out[m[1]] = items.join(', '); continue; }
    }
    let v = m[2].trim();
    const q = /^(['"])(.*)\1(\s+#.*)?$/.exec(v);
    v = q ? q[2] : v.replace(/\s+#.*$/, '');
    out[m[1]] = v.trim();
  }
  return out;
}

/**
 * El texto después de aplicar al archivo la sección de un parche de Codex (`*** Update File: <ruta>`), como llega
 * normalizado a un Edit (scripts/lib/hook-io.js, `editEventsFrom`): cada tramo `@@` cambia su bloque viejo (renglones con
 * « » o «-») por el nuevo (« » o «+»). Null si la sección no está o un tramo no aplica.
 */
function conParche(actual, parche, filePath, cwd) {
  const lineas = String(parche || '').split('\n');
  let i = lineas.findIndex((l) => { const m = /^\*\*\* Update File: (.+)$/.exec(l); return m && (mismaRutaDelParche(m[1], filePath, cwd)); });
  if (i < 0) return null;
  const tramos = [];
  // `*** Move to:` y `*** End of File` son parte de la sección; la cierra el encabezado del archivo siguiente o el final
  for (i += 1; i < lineas.length && !/^\*\*\* (Update File|Add File|Delete File|End Patch)/.test(lineas[i]); i++) {
    const l = lineas[i];
    if (/^\*\*\* (Move to|End of File)/.test(l)) continue;
    if (l.startsWith('@@')) { tramos.push({ viejo: [], nuevo: [] }); continue; }
    if (!tramos.length) tramos.push({ viejo: [], nuevo: [] });
    const t = tramos[tramos.length - 1];
    if (l.startsWith('-')) t.viejo.push(l.slice(1));
    else if (l.startsWith('+')) t.nuevo.push(l.slice(1));
    else { const c = l.startsWith(' ') ? l.slice(1) : l; t.viejo.push(c); t.nuevo.push(c); }
  }
  if (!tramos.length) return null;
  let texto = actual;
  for (const t of tramos) {
    const viejo = t.viejo.join('\n');
    if (!viejo) return null;
    const k = texto.indexOf(viejo);
    if (k < 0) return null;
    texto = texto.slice(0, k) + t.nuevo.join('\n') + texto.slice(k + viejo.length);
  }
  return texto;
}

/** Los renglones de la sección de un archivo en un parche de Codex (`*** <op> File: <ruta>`), o null si no está. */
// ¿Nombra el parche este archivo? Sus rutas se resuelven contra la carpeta del parche (`event.cwd`), como las resuelve
// hook-io, no contra la del proceso del gancho
function mismaRutaDelParche(r, filePath, cwd) {
  const ruta = r.trim();
  return path.resolve(cwd || process.cwd(), ruta) === path.resolve(filePath) || filePath.endsWith(`/${ruta.replace(/^\.\//, '')}`);
}

function seccionDe(parche, op, filePath, cwd) {
  const lineas = String(parche || '').split('\n');
  const mismo = (r) => mismaRutaDelParche(r, filePath, cwd);
  const i = lineas.findIndex((l) => { const m = new RegExp(`^\\*\\*\\* ${op} File: (.+)$`).exec(l); return m && mismo(m[1]); });
  if (i < 0) return null;
  const out = [];
  for (let k = i + 1; k < lineas.length && !/^\*\*\* (Update File|Add File|Delete File|End Patch)/.test(lineas[k]); k++) out.push(lineas[k]);
  return out;
}

// El texto entero del documento después de esta escritura: el de un Write, el archivo con el reemplazo de un Edit, o el
// archivo con el parche de Codex. Un parche que no se puede aplicar suma los renglones nuevos de SU sección a la cabecera
// de hoy: así un `+estado: aprobado` se ve igual. Borrar el archivo da null: borrar no aprueba ni escribe nada.
function textoNuevo(event, filePath) {
  const ti = event.tool_input || {};
  if (event.tool_name === 'Write') return String(ti.content || '');
  let actual = '';
  try { actual = fs.readFileSync(filePath, 'utf8'); } catch (_e) { actual = ''; }
  const viejo = String(ti.old_string || '');
  const nuevo = String(ti.new_string || '');
  const parche = ti.command || ti.patch || ti.input;
  if (!viejo && !nuevo && typeof parche === 'string' && parche.includes('*** ')) {
    if (seccionDe(parche, 'Delete', filePath, event.cwd)) return null;
    const aplicado = conParche(actual, parche, filePath, event.cwd);
    if (aplicado !== null) return aplicado;
    const agregados = (seccionDe(parche, 'Update', filePath, event.cwd) || []).filter((l) => /^\+[A-Za-z_][\w-]*\s*:/.test(l)).map((l) => l.slice(1));
    const fm = (actual.replace(/^﻿/, '').match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
    return `---\n${agregados.join('\n')}\n${fm}\n---\n`;
  }
  if (!viejo) return nuevo;
  return ti.replace_all ? actual.split(viejo).join(nuevo) : actual.replace(viejo, () => nuevo);
}

const SENSIBLES = ['estado', 'status', 'validacion', 'escrito_por', 'validado_por', 'validationTarget', 'template'];
const nombresDe = (claves) => claves.map((k) => (SENSIBLES.includes(k) ? `\`${k}:\`` : k)).join(', ');
const COMO_SE_ESCRIBE = 'cada clave que decide va una sola vez, en un renglón sin sangría, como `clave: valor`, con el valor en el mismo renglón y sin barra invertida';
const APROBADO = (c) => /^(aprobado|aprobada)$/i.test(c.estado || '') || /^approved$/i.test(c.status || '');
const mismoAutor = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * La raíz del repo: la carpeta más cercana hacia arriba con `.git`, sin tope de profundidad. Con un tope, un documento
 * más hondo quedaba sin raíz y el control no lo miraba.
 */
function raizDelRepo(p) {
  if (!p) return null;
  let dir = path.resolve(String(p));
  try { if (!fs.statSync(dir).isDirectory()) dir = path.dirname(dir); } catch (_e) { dir = path.dirname(dir); }
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const arriba = path.dirname(dir);
    if (arriba === dir) return null;
    dir = arriba;
  }
}

/**
 * ¿Trae la cabecera del informe la huella del flujo de validación de BMAD? Es la lista `validationStepsCompleted:` con
 * algún paso del flujo (`step-v-NN…`) como ítem: en una línea (`[a, b]`), partida en varios renglones, o en bloque
 * (`- a`, con sangría o sin ella, como la escribe un lector de YAML). Un texto suelto que nombra un paso no es la lista.
 * La misma huella en otra clave (`stepsCompleted:`) no cuenta: ningún informe de validación real la usa.
 */
function huellaDeBmad(texto) {
  const fm = (String(texto || '').replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1];
  if (!fm) return false;
  const lineas = fm.split(/\r?\n/);
  const i = lineas.findIndex((l) => /^validationStepsCompleted\s*:/.test(l));
  if (i < 0) return false;
  const quitar = (v) => v.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  const paso = (v) => /^step-v-\d+(?:-[\w-]+)?$/.test(v);
  let resto = lineas[i].replace(/^validationStepsCompleted\s*:\s*/, '').replace(/\s+#.*$/, '').trim();
  let items = [];
  if (resto.startsWith('[')) {
    // la lista corta, aunque siga en los renglones de abajo hasta el «]»
    for (let k = i + 1; !resto.includes(']') && k < lineas.length; k++) resto += ` ${lineas[k].trim()}`;
    const m = /^\[(.*)\]$/.exec(resto);
    if (!m) return false;
    items = m[1].split(',').map(quitar).filter(Boolean);
  } else if (!resto) {
    for (let k = i + 1; k < lineas.length; k++) {
      const it = /^\s*-\s+(.*)$/.exec(lineas[k]);
      if (!it) break;
      items.push(quitar(it[1]));
    }
  }
  return items.some(paso);
}

/**
 * La ruta canónica: absoluta y resuelta como el disco, tramo por tramo. Cada carpeta que existe se resuelve con
 * `realpathSync.native` (los enlaces, y en Mac y Windows las mayúsculas que tiene en el disco), y un «..» sube desde la
 * carpeta real, como lo haría el disco, no desde el texto. Desde el primer tramo que no existe, el resto va como texto:
 * un enlace roto ahí no llega, porque escribir a través de uno frena antes (`enlaceRoto`).
 */
function canonica(p) {
  const s = String(p);
  const abs = path.isAbsolute(s) ? s : `${process.cwd()}${path.sep}${s}`;
  const raizDelDisco = path.parse(abs).root;
  let actual = raizDelDisco;
  try { actual = fs.realpathSync.native(raizDelDisco); } catch (_e) { /* tal cual */ }
  const resto = [];
  for (const tramo of abs.slice(raizDelDisco.length).split(/[\\/]+/).filter(Boolean)) {
    if (tramo === '.') continue;
    if (resto.length) { if (tramo === '..') resto.pop(); else resto.push(tramo); continue; }
    if (tramo === '..') { actual = path.dirname(actual); continue; }
    const siguiente = path.join(actual, tramo);
    if (fs.existsSync(siguiente)) {
      try { actual = fs.realpathSync.native(siguiente); } catch (_e) { actual = siguiente; }
      continue;
    }
    resto.push(tramo);
  }
  return path.join(actual, ...resto);
}

/**
 * ¿La ruta pasa por un enlace dentro de su repo? Mira cada tramo que existe desde la raíz del repo (sano, roto o hacia
 * afuera: `lstat` no lo sigue). La planificación no admite enlaces: por uno, el disco lleva la ruta a otro lugar que el
 * texto, y comparar rutas deja de servir. Lo de arriba del repo (en Mac, `/var` es `/private/var`) no cuenta.
 */
function pasaPorEnlace(p) {
  const abs = path.resolve(String(p));
  const raiz = raizDelRepo(abs);
  if (!raiz) return false;
  const rel = path.relative(raiz, abs);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false;
  let actual = raiz;
  for (const tramo of rel.split(path.sep)) {
    actual = path.join(actual, tramo);
    let st;
    try { st = fs.lstatSync(actual); } catch (_e) { return false; }
    if (st.isSymbolicLink()) return true;
  }
  return false;
}
/**
 * ¿Escribir en esta ruta pasa por un enlace roto dentro de un repo? Se recorre como el disco: cada tramo que existe se
 * resuelve y un «..» sube desde la carpeta real. A través de un enlace roto el disco escribe y crea el archivo donde
 * apunta, y no hay forma segura de saber dónde: devuelve ese enlace, o null.
 */
function enlaceRoto(p) {
  const abs = path.resolve(String(p));
  const raizDelDisco = path.parse(abs).root;
  let actual = raizDelDisco;
  for (const tramo of abs.slice(raizDelDisco.length).split(/[\\/]+/).filter(Boolean)) {
    if (tramo === '.') continue;
    if (tramo === '..') { actual = path.dirname(actual); continue; }
    const siguiente = path.join(actual, tramo);
    let st;
    try { st = fs.lstatSync(siguiente); } catch (_e) { return null; }
    if (st.isSymbolicLink() && !fs.existsSync(siguiente)) return raizDelRepo(siguiente) ? siguiente : null;
    try { actual = fs.realpathSync.native(siguiente); } catch (_e) { return null; }
  }
  return null;
}

const SIN_ENLACES = 'la planificación no admite enlaces: escribí el archivo real';

/**
 * Regla 12.4: un PRD con `estado: aprobado` (o `status: approved`) necesita la validación de otro agente con su informe en
 * el repo. Devuelve el motivo para frenar, o null si vale. El informe es `validacion: <ruta>`, relativa a la raíz del repo;
 * vale si nombra a quien validó (`validado_por:`, distinto de `escrito_por:` del PRD) o si es un informe de BMAD
 * (`validationTarget:`) sobre este PRD.
 */
function motivoDelPrd(filePath, cab, event = {}, zona = null) {
  const raras = [...cab.ilegibles];
  if (raras.length) return `no sé leer la cabecera: ${nombresDe(raras)} no está escrito de una forma que sé leer, o se repite; ${COMO_SE_ESCRIBE}`;
  if (!APROBADO(cab)) return null;
  const como = 'escribí en su cabecera `validacion: <ruta del informe, desde la raíz del repo>` y `escrito_por: <quién lo escribió>`; el informe dice `validado_por: <otro agente>`';
  if (!cab.validacion) return `falta validacion: un PRD no se aprueba sin la validación de otro agente con su informe en el repo. Para aprobarlo, ${como}`;
  const raizCruda = raizDelRepo(filePath);
  const raiz = raizCruda && canonica(raizCruda);
  if (!raiz) return 'no encuentro la raíz del repo del PRD: sin ella no puedo leer el informe de validación';
  const informe = path.resolve(raiz, cab.validacion);
  const rel = path.relative(raiz, informe);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return `validacion: ${cab.validacion} sale del repo: el informe tiene que estar adentro`;
  // el mismo archivo aunque se lo nombre con otras mayúsculas (un disco que no las distingue): se compara el archivo
  const mismoArchivo = (a, b) => { try { const x = fs.statSync(a); const y = fs.statSync(b); return x.ino === y.ino && x.dev === y.dev; } catch (_e) { return false; } };
  if (pasaPorEnlace(informe)) return `validacion: ${cab.validacion} pasa por un enlace: ${SIN_ENLACES}`;
  if (informe === path.resolve(filePath) || mismoArchivo(informe, filePath)) return `validacion: ${cab.validacion} es el mismo PRD: el informe de validación es otro archivo`;
  let texto;
  try { texto = fs.readFileSync(informe, 'utf8'); } catch (_e) {
    // en Codex el informe y la aprobación pueden llegar en el mismo parche: el informe nuevo se lee del parche
    const ti = event.tool_input || {};
    const nuevo = seccionDe(ti.command || ti.patch || ti.input, 'Add', informe, event.cwd);
    if (!nuevo) return `validacion: ${cab.validacion} no existe en el repo`;
    texto = nuevo.filter((l) => l.startsWith('+')).map((l) => l.slice(1)).join('\n');
  }
  const inf = cabeceraDe(texto);
  if (!inf.tieneCabecera) return `no sé leer la cabecera del informe ${cab.validacion}: no tiene una cabecera entre «---» al comienzo. Escribila con \`validado_por: <otro agente>\`, o validá el PRD con el flujo de BMAD, que la escribe con \`validationTarget:\` y su huella, \`validationStepsCompleted:\``;
  const rarasInforme = [...inf.ilegibles];
  if (rarasInforme.length) return `no sé leer la cabecera del informe ${cab.validacion}: ${nombresDe(rarasInforme)} no está escrito de una forma que sé leer, o se repite; ${COMO_SE_ESCRIBE}`;
  if (inf.validationTarget) {
    // siempre que el informe nombre su documento, tiene que ser este PRD (también con `validado_por:`): la ruta exacta
    // desde la raíz del repo, porque con las subcarpetas puede haber dos `prd.md` y ni el nombre solo ni el final de la
    // ruta alcanzan. Un PRD de `specs/planning-artifacts/` también se puede nombrar desde `specs/` o con la carpeta de
    // salida de BMAD 6 (`_bmad-output/planning-artifacts/`), de donde se mudaba. Una ruta absoluta (BMAD 6 la escribe así
    // en algunas máquinas) vale si cae exactamente en el PRD; la de otra máquina no se puede comprobar
    // Una sola forma de comparar: la ruta canónica (absoluta y resuelta como el disco) del PRD contra la del archivo que
    // nombra el informe. Relativa, se lee desde la raíz del repo; si ahí existe un archivo, es ése. Sólo si no existe
    // vale como el nombre que tenía este PRD antes de mudarse: desde `specs/` (`planning-artifacts/…`) o en la carpeta de
    // salida de BMAD 6 (`_bmad-output/planning-artifacts/…`). Un `..` no se acepta: el texto lo acorta de una forma y el
    // disco, por un enlace, de otra
    const destino = inf.validationTarget.replace(/\\/g, '/').replace(/^\{project-root\}\//, '');
    if (destino.split('/').includes('..')) return `el informe ${cab.validacion} nombra su PRD con «..» (validationTarget: ${inf.validationTarget}): escribí la ruta sin «..», desde la raíz del repo`;
    const otraMaquina = `el informe ${cab.validacion} nombra su PRD con una ruta absoluta que no cae en este repo (validationTarget: ${inf.validationTarget}): si es la ruta de otra máquina, escribila desde la raíz del repo`;
    if (/^[A-Za-z]:\//.test(destino) && process.platform !== 'win32') return otraMaquina;
    const prdCanon = canonica(filePath);
    let candidatos;
    if (path.isAbsolute(destino)) {
      const rel = path.relative(canonica(raiz), canonica(destino));
      if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return otraMaquina;
      candidatos = [destino];
    } else {
      const desdeLaRaiz = path.join(raiz, destino);
      candidatos = [desdeLaRaiz];
      if (!fs.existsSync(desdeLaRaiz) && zona && zona.planificacion) {
        if (destino.startsWith('planning-artifacts/')) candidatos.push(path.join(raiz, 'specs', destino));
        if (destino.startsWith('_bmad-output/planning-artifacts/')) candidatos.push(path.join(raiz, 'specs', destino.slice('_bmad-output/'.length)));
      }
    }
    // un archivo que no existe se compara exacto, mayúsculas incluidas: no se sabe si el disco las distingue
    if (candidatos.some(pasaPorEnlace)) return `el documento que nombra el informe ${cab.validacion} pasa por un enlace: ${SIN_ENLACES}`;
    // en una mudanza, el informe puede nombrar todavía el lugar de origen: es el mismo documento
    const origenCanon = event.tool_input && event.tool_input.moved_from ? canonica(event.tool_input.moved_from) : null;
    const coincide = candidatos.some((c) => canonica(c) === prdCanon || (origenCanon && canonica(c) === origenCanon));
    if (!coincide) return `el informe ${cab.validacion} es de otro documento (validationTarget: ${inf.validationTarget})`;
    // un informe de BMAD (sin `validado_por:`) no tiene autores que comparar: vale si trae la huella de su flujo de
    // validación, `validationStepsCompleted:` con los pasos del flujo (`step-v-NN-…`), como la traen los informes reales.
    // Escribirla a mano a propósito queda como límite: el control es contra errores, no contra quien quiere esquivarlo.
    // Con `validado_por:`, sigue la comparación de autores
    if (!inf.validado_por) {
      if (huellaDeBmad(texto)) return null;
      return `el informe ${cab.validacion} nombra el PRD pero no dice quién validó ni trae la huella del flujo de validación de BMAD (\`validationStepsCompleted:\` con sus pasos): escribí \`validado_por: <otro agente>\` en su cabecera, o validalo con el flujo de BMAD`;
    }
  }
  if (!inf.validado_por) return `el informe ${cab.validacion} no dice quién validó: falta validado_por: en su cabecera`;
  if (!cab.escrito_por) return 'falta escrito_por: en la cabecera del PRD (quién lo escribió), para ver que lo validó otro';
  if (mismoAutor(inf.validado_por, cab.escrito_por)) return `lo validó el mismo que lo escribió (${cab.escrito_por}): la validación es de otro agente`;
  return null;
}

// Regla 12.4: cada documento de planificación dice en su cabecera con qué método y qué proceso se hizo. Sólo avisa.
function avisoDeCabecera(cab) {
  const faltan = [];
  if (!cab.metodo && !cab.stepsCompleted && !cab.template) faltan.push('metodo:');
  if (!cab.proceso) faltan.push('proceso:');
  if (!faltan.length) return null;
  return `Regla 12.4 (workflow-orchestration.md §12): a la cabecera de este documento de planificación le falta ${faltan.join(' y ')}. `
    + 'Cada documento dice cómo se hizo, por ejemplo:\n  metodo: bmad | sin-bmad | otro\n  proceso: <qué pasos se siguieron>';
}

/**
 * La carpeta de salida de BMAD 7 del repo, como la resuelve la 7: `core.output_folder` de la última capa que lo dice
 * (`_bmad/config.toml`, `_bmad/custom/config.toml`, `_bmad/custom/config.user.toml`), con `{project-root}`; sin ninguna,
 * `_bmad-output`. Una forma que esto no sabe leer (otra variable, una tabla en línea, una comilla sin cerrar) se dice en
 * `problema`, y entonces se mira además `_bmad-output`: mejor de más que una carpeta sin mirar. La capa de la casa
 * (`~/.bmad/config.toml`) no se lee: es de cada persona.
 */
function salidaDe(raiz) {
  let carpeta = '_bmad-output';
  let problema = null;
  for (const capa of ['config.toml', path.join('custom', 'config.toml'), path.join('custom', 'config.user.toml')]) {
    let texto = '';
    try { texto = fs.readFileSync(path.join(raiz, '_bmad', capa), 'utf8'); } catch (_e) { continue; }
    let seccion = '';
    for (const linea of texto.split(/\r?\n/)) {
      const sec = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(linea);
      if (sec) { seccion = sec[1].trim(); continue; }
      if (!/output_folder/.test(linea) || /^\s*#/.test(linea)) continue;
      if (seccion && seccion !== 'core') continue;
      const m = /^\s*output_folder\s*=\s*(["'])([^"']*)\1\s*(#.*)?$/.exec(linea);
      const valor = m && seccion === 'core' ? m[2].replace(/\{project-root\}\/?/g, '') : null;
      if (valor === null || /[{}]/.test(valor)) { problema = `no sé leer \`output_folder\` en _bmad/${capa.split(path.sep).join('/')} («${linea.trim()}»): miro también _bmad-output`; continue; }
      const rel = path.relative(raiz, path.resolve(raiz, valor || '.'));
      if (rel.startsWith('..') || path.isAbsolute(rel)) { problema = `\`output_folder\` de _bmad/${capa.split(path.sep).join('/')} sale del repo (${valor}): esa carpeta no la miro`; continue; }
      carpeta = rel.split(path.sep).join('/') || '.';
    }
  }
  return { carpetas: problema ? [...new Set([carpeta, '_bmad-output'])] : [carpeta], problema };
}

// Los archivos que son tickets de BMAD 7 (o historias del arnés), no planificación: historias, errores, pruebas de
// concepto, sus planes y retrospectivas, `tickets.toml` y las notas (`notes.md`, `.memlog.md`)
const ES_TICKET = /^(?:(?:story|bug|spike)-.*\.md|notes\.md|.*-plan\.md|.*-retrospective\.md|\d+-\d+-.*\.md|\..*)$/i;

/**
 * Dónde cae el documento: en `specs/planning-artifacts/` (con sus subcarpetas) o, en un repo con BMAD 7
 * (`_bmad/config.toml`), en su carpeta de salida. Devuelve `{ dentro, planificacion, aviso }` (la ruta del documento
 * desde esa carpeta) o null. Los tickets quedan afuera; lo demás del árbol de la 7, también bajo `tickets/` (el PRD de
 * una épica vive en la carpeta de la épica, dentro del `tickets/` de su iniciativa), es planificación.
 */
function zonaDe(filePath) {
  if (!/\.md$/i.test(filePath)) return null;
  let dentro = null;
  let aviso = null;
  let enSalida = false;
  const m = /\/specs\/planning-artifacts\/((?:[^/]+\/)*[^/]+\.md)$/i.exec(filePath);
  if (m) dentro = m[1];
  else {
    const raizCruda = raizDelRepo(filePath);
    const raiz = raizCruda && canonica(raizCruda);
    if (!raiz || !fs.existsSync(path.join(raiz, '_bmad', 'config.toml'))) return null;
    const rel = path.relative(raiz, canonica(filePath)).split(path.sep).join('/');
    const s = salidaDe(raiz);
    // la carpeta de la configuración, también resuelta como el disco (sus mayúsculas reales)
    const enDisco = (c) => (c === '.' ? '.' : path.relative(raiz, canonica(path.join(raiz, c))).split(path.sep).join('/'));
    const salida = s.carpetas.map(enDisco).find((c) => c === '.' || rel.startsWith(`${c}/`));
    if (!salida) return null;
    dentro = salida === '.' ? rel : rel.slice(salida.length + 1);
    aviso = s.problema;
    enSalida = true;
  }
  const partes = dentro.split('/');
  const enTickets = partes.slice(0, -1).some((p) => p === 'tickets' || p === 'backlog');
  if ((enSalida || enTickets) && ES_TICKET.test(partes[partes.length - 1])) return null;
  return { dentro, planificacion: !enSalida, aviso };
}

// Un PRD: por el nombre del archivo, por la carpeta del documento de BMAD 7 (`prd-<slug>/`) o por su plantilla (`prd`,
// `prd-epic`, `prd-program`; `checklist-prd` no es un PRD)
const esPrd = (dentro, cab) => {
  const partes = dentro.split('/');
  return /prd/i.test(partes[partes.length - 1]) || (partes.length > 1 && /^prd(?:[-_]|$)/i.test(partes[partes.length - 2]))
    || /^prd(?:-[a-z0-9]+)*$/i.test(String(cab.template || '').trim());
};

function handle(event) {
  // 🔴 `Edit` TAMBIÉN: con `tool_name !== 'Write'` el hook sólo vería la CREACIÓN del artefacto y nunca su
  // edición — que es la forma normal de cambiar un mapa de navegación ya existente.
  if (!event || (event.tool_name !== 'Write' && event.tool_name !== 'Edit')) return null;
  // el destino de un `*** Move to:` de Codex es un documento nuevo, con el texto del origen después de su sección del
  // parche: se juzga como una escritura de ese texto en el destino. El evento del origen mira sólo el origen: si el
  // origen está fuera de la planificación, o no es un PRD, nadie más miraría el destino
  if (event.tool_input?.move_from) {
    const ti = event.tool_input;
    const origen = String(ti.move_from);
    const texto = textoNuevo({ ...event, tool_input: { ...ti, file_path: origen, move_from: undefined } }, origen);
    if (texto === null) return null;
    // el parche sigue en el evento: el informe de validación puede llegar en el mismo parche
    event = { ...event, tool_name: 'Write', tool_input: { file_path: ti.file_path, content: texto, command: ti.command, patch: ti.patch, input: ti.input, moved_from: origen } };
  }
  const crudo = String(event.tool_input?.file_path || '').replace(/\\/g, '/');
  const roto = crudo && enlaceRoto(crudo);
  if (roto) return { block: `⛔ Regla 12.4 (workflow-orchestration.md §12): ${crudo.split('/').pop()} pasa por un enlace roto (${roto}): a través de uno, el disco crea el archivo donde apunta. Escribí el archivo real.` };
  // la ruta del documento, resuelta como el disco: así se decide si es planificación y se compara con el informe
  const filePath = /\.md$/i.test(crudo) ? canonica(crudo).split(path.sep).join('/') : crudo;
  const zonaCruda = zonaDe(path.posix.normalize(crudo));
  if (crudo.split('/').includes('..') && (zonaCruda || zonaDe(filePath))) {
    return { block: `⛔ Regla 12.4 (workflow-orchestration.md §12): la ruta de ${crudo.split('/').pop()} trae «..»: por un enlace, el disco puede llevarla a otro lugar que el texto. Escribí la ruta del documento sin «..».` };
  }
  const zona = zonaDe(filePath);
  if ((zonaCruda || zona) && pasaPorEnlace(crudo)) {
    return { block: `⛔ Regla 12.4 (workflow-orchestration.md §12): ${crudo.split('/').pop()} pasa por un enlace: ${SIN_ENLACES}.` };
  }
  if (!zona) return null;
  const nombre = filePath.split('/').pop();
  const nuevo = textoNuevo(event, crudo);
  if (nuevo === null) return null;
  const cab = cabeceraDe(nuevo);

  // el freno del PRD aprobado (regla 12.4), antes que todo lo que sólo avisa
  // un `template:` que no sé leer puede ser `template: prd`, y un alias o una clave entre comillas con escapes puede
  // armar una: se revisa como PRD, y frena
  if (esPrd(zona.dentro, cab) || [...cab.ilegibles].some((k) => k === 'template' || !SENSIBLES.includes(k))) {
    const motivo = motivoDelPrd(filePath, cab, event, zona);
    const queda = APROBADO(cab) ? 'queda aprobado sin una validación que valga' : 'no se puede revisar';
    if (motivo) return { block: `⛔ Regla 12.4 (workflow-orchestration.md §12): ${nombre} ${queda}: ${motivo}.${zona.aviso ? ` (Además: ${zona.aviso}.)` : ''}` };
  }
  const avisos = zona.aviso ? [`Regla 12.4: ${zona.aviso}.`] : [];
  // en una subcarpeta o en la salida de BMAD 7, sólo se pide método y proceso a un documento que tiene cabecera: ahí
  // viven también notas, pedidos de cambio y pedazos de un PRD partido
  const enLaRaiz = !zona.dentro.includes('/') && /\/specs\/planning-artifacts\//.test(filePath);
  const cabecera = enLaRaiz || Object.keys(cab).length ? avisoDeCabecera(cab) : null;
  if (cabecera) avisos.push(cabecera);
  const regla121 = ARTIFACT_NAME_RE.test(nombre) ? avisoRegla121(event, filePath) : null;
  if (regla121) avisos.push(regla121);
  return avisos.length ? { reminder: avisos.join('\n\n') } : null;
}

// La regla 12.1 y la marca de deriva de navegación, con el filtro de nombre de siempre.
function avisoRegla121(event, filePath) {
  // La MARCA de deriva de navegación: WIRING-C5 compara el código contra este documento en un solo
  // sentido (código nuevo → documento). Si el documento cambia, las pantallas ya escritas no se
  // revisan nunca más. La marca la lee el cierre de la próxima story de interfaz.
  // Va ANTES del `return null` de la regla 12.1: un artefacto que SÍ declara `reconciles:` cumple
  // esa regla y aun así cambió el modelo de navegación.
  try {
    const nd = require('./lib/navigation-drift.js');
    if (nd.esMapaDeNavegacion(filePath)) {
      const raiz = raizDelRepo(filePath);
      if (raiz) nd.marcar(raiz, path.relative(raiz, filePath), event.tool_name);
    }
  } catch (_e) { /* la marca es best-effort: nunca rompe la edición */ }

  const content = event.tool_input?.content || event.tool_input?.new_string || '';
  const fm = (content.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  if (/^reconciles\s*:/m.test(fm)) return null; // cumple la regla

  const isNew = !fs.existsSync(filePath);
  return `Regla 12.1 (workflow-orchestration.md §12): estás ${isNew ? 'creando' : 'reescribiendo'} un artefacto de planning ` +
      `(${filePath.split('/').pop()}) SIN bloque \`reconciles:\` en el frontmatter. Si toca un dominio ya cubierto por un ` +
      `artefacto APROBADO previo (catálogo de pantallas, UX spec, architecture, PRD), DEBE declarar:\n` +
      `  reconciles:\n    - "<path artefacto previo> (<aprobado-cliente|interno>)"\n  supersedes_in:   # opcional\n` +
      `y resolver cada divergencia en una sección "Reconciliación". Sin eso el artefacto no pasa de draft. ` +
      `Si cambia un modelo FIRMADO por el cliente → CR registrado (Regla 12.3). ` +
      `Si NO hay artefacto previo del dominio → ignorá este reminder (es advisory). ` +
      `Caso disparador: UX spec V7 ignoró el catálogo firmado → drift invisible hasta Story 13.0.`;
}

module.exports = { handle };

if (require.main === module) {
  try {
    const stdin = fs.readFileSync(0, 'utf8');
    const r = handle(stdin ? JSON.parse(stdin) : null);
    if (r && r.block) { process.stderr.write(`${r.block}\n`); process.exit(2); }
    if (r && r.reminder) process.stdout.write(`<system-reminder>\n${r.reminder}\n</system-reminder>\n`);
    process.exit(0);
  } catch {
    process.exit(0); // fallo abierto: un error del control nunca rompe el Write
  }
}
