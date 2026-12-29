#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * download-runs.js — LAS CORRIDAS DE TODO EL EQUIPO, DESDE EL BUZÓN, PARA QUIEN PUEDE LEERLAS
 *
 * Todas las máquinas suben sus corridas al buzón de Azure Storage con una llave que sólo escribe
 * (`upload-runs.js`). Leerlas pide el rol «Storage Blob Data Reader» sobre el contenedor, que tienen
 * sólo quienes el dueño del buzón autorizó. Este guion baja lo nuevo o cambiado a
 * `~/.tycon/state/corridas-buzon/<maquina>/`, que es de donde lee la vista de corridas.
 *
 * Con la sesión de `az` que la persona YA tiene: pide un token para storage con el tenant del buzón
 * (`corridas-buzon.json → tenant` — DevB es invitado en ese tenant, y su `az` por default pediría el token
 * en el suyo), lista el contenedor y baja por HTTPS.
 *
 * 🔴 EN LA MÁQUINA DE OTRO NO HACE NADA, Y NUNCA PREGUNTA. Sin `az`, sin sesión o sin el rol (403): no
 *    baja, no crea la carpeta, sale 0 y lo anota UNA vez por día. `az` corre sin entrada (stdin cerrado) y
 *    con tope de tiempo: no puede abrir un login ni esperar una respuesta.
 *
 * LAS CORRIDAS EN CURSO Y CÓMO LE FUE (T-501): baja también `<maquina>/en-curso/<archivo>.json` (la versión más nueva),
 * al espejo en la misma ruta, y cada pasada deja `.ultima-bajada.json` en el espejo: la hora, el código, el estado y si
 * leyó entero. Lo lee el aviso de «hay lugar» de la coordinadora (office/project-stories.js → runsOfTheMailbox).
 *
 * Qué se baja: sólo nombres con forma `<maquina>/<volcado, hilo o cambio>`, `<maquina>/registros/<registro>` o
 * `<maquina>/office-keys/<huella>.json`, todas las huellas, sin contarlas como corridas (lo que la subida escribe), y sus
 * versiones: `<maquina>/v<versión>/<archivo>` y
 * `<maquina>/registros/v<versión>/<registro>` (la subida no pisa: lo que vuelve a subir lleva versión). De cada
 * corrida se baja SÓLO la versión más nueva (el nombre sin versión es la más vieja; las otras se cuentan en
 * `versiones_viejas`), y de los registros de cada máquina el juego más nuevo que está COMPLETO —su cobertura, y cada
 * fuente que declara `medido` con su archivo—; uno más nuevo incompleto se cuenta en `versiones_incompletas`. Todo
 * queda en la ruta de siempre del espejo (`<maquina>/<archivo>`, `<maquina>/registros/<registro>`): los lectores no
 * cambian.
 * Lo demás se cuenta como `ignorados` y no toca el disco. Cada archivo se escribe entero o no se escribe
 * (temporal + rename, verificando tamaño y Content-MD5). Qué ya está al día: tamaño + Content-MD5 del
 * listado contra el archivo local; si el listado no trae MD5, la Etag que se recordó al bajarlo
 * (`~/.tycon/state/mailbox-downloads.json`). El sello diario de «sin permiso» es
 * `download-runs-no-permission.seal`, en la misma carpeta.
 *
 * Uso:
 *   node scripts/metrics/download-runs.js [--json] [--budget-ms N] [--threads-since <fecha>] [--instincts] [--merges-to <dir>]
 *   node scripts/metrics/download-runs.js --overwrites-report [--json]
 *   node scripts/metrics/download-runs.js --harness-node-report [--json]
 *   node scripts/metrics/download-runs.js --bmad7-report [--json]
 *
 *   --harness-node-report: sólo LISTA el contenedor, como --overwrites-report, y dice por máquina si su
 *   place.json es de una versión que trae el Node propio del arnés; `todas: true` decide cuándo sacar Node 22 de la CI.
 *   --bmad7-report: lo mismo, con qué BMAD tiene cada máquina y si puede correr la 7 (uv y un Python 3.11 o más), del
 *   bloque `bmad` de su place.json: a quién le falta algo antes de pasar a todo el equipo a la 7.
 *
 *   (los archivos se bajan de a 8 a la vez, por fases: huellas de las oficinas, registros, coberturas y corridas; `bajar({ concurrencia })` lo
 *   cambia; de a uno, la primera pasada de un espejo vacío no entraría en el tope del sitio). Entre los que vuelan a la
 *   vez no se piden más de 128 MB del listado (`TOPE_EN_VUELO`; `bajar({ topeEnVueloBytes })` lo cambia)
 *   Sin opciones, o con --no-threads: baja los registros y los volcados, NUNCA los hilos ni los cambios de git
 *   (`*.hilo.jsonl.gz`, `*.cambio.json.gz`: traen código de todos los repos, y pesan gigas); los cuenta en `omitidos`. El
 *   que quedó de otra pasada se borra a los 7 días de bajado, si el buzón lo tiene igual (en una máquina, no en el sitio).
 *   --no-threads gana sobre --threads-since: lo pasa el nocturno del tablero, que no tiene por qué tener conversaciones.
 *
 *   --threads-since <AAAA-MM-DD>: baja los hilos y los cambios de git sólo de las corridas cuyo nombre
 *   (`<story>-<AAAA-MM-DD>T<hhmm>`, o `<story>-<AAAAMMDDhhmmss>-sin-cerrar`) es de esa fecha o posterior; los
 *   demás, en `omitidos`. Un nombre sin fecha baja
 *   igual. Los volcados y los registros bajan siempre. Lo usa la revisión nocturna de las ejecuciones, que lee las
 *   conversaciones de los últimos días. Con --no-threads, no baja ninguna.
 *
 *   --instincts: baja también los días de instintos (`<maquina>/instincts/v<versión>/<día>.jsonl.gz`, la versión más
 *   nueva de cada día) a `<maquina>/instincts/<día>.jsonl.gz`. Traen comandos: sin la opción —el nocturno, el sitio—
 *   no se bajan y se cuentan en `omitidos`, uno por carpeta y día. Lo usa el que propone instintos.
 *   --workdays: baja también los días de horas y tokens (`<maquina>/jornadas/v<versión>/<día>.json`, la versión más
 *   nueva de cada día) a `<maquina>/jornadas/<día>.json`. Sin la opción se cuentan en `omitidos`, como los instintos. Lo
 *   pide el sitio (`jornadas: true`, por scripts/site/cloud/azure.js) para la pestaña «Horas y tokens».
 *   --only-office-keys: baja SÓLO las huellas de las oficinas (`<maquina>/office-keys/<huella>.json`); lo demás se cuenta
 *   en `omitidos`. No poda el espejo ni rehace la unión de carpetas: lo pide el sitio (`soloHuellas: true`) cuando una
 *   oficina espera su huella, sin esperar la pasada entera.
 *
 *   --merges-to <dir>: baja también los archivos de métricas de cada merge (`<maquina>/merges/<archivo>` y sus
 *   versiones, la más nueva de cada uno) al espejo, y deja en <dir> uno por merge de todas las máquinas: el que trae
 *   vueltas y, entre iguales, el más nuevo. Lo cuenta en `merges: { bajados, repetidos }`. Lo usa el nocturno del
 *   tablero, que después los junta con `merge-metrics.js juntar`. Sin la opción, esos blobs van a `ignorados`.
 *
 *   --overwrites-report: sólo LISTA el contenedor —no baja nada, no escribe el espejo— y cuenta los blobs
 *   re-escritos (última modificación más de 1 s después de la creación) por tipo y por máquina con su alias, y si cada
 *   máquina declara en su place.json una versión lista para que la política pase a «sólo crear». Es la medición que va
 *   antes de cambiar la política.
 *
 *   El resultado dice `codigo` (el de salida) y `completo`: true SÓLO si salió 0, el estado es `bajado` o `al_dia` y
 *   no quedó nada sin tiempo. Es EL criterio de «el buzón se leyó entero»: lo leen el pipeline y el generador del
 *   tablero, que no lo reescriben.
 *
 * Al terminar cada bajada (también una parcial) deja en el espejo `.carpetas-de-maquina.json`: qué
 * carpeta vieja de una máquina es la historia de qué carpeta nueva `<nombre>-<código>` (ver `carpetasDeMaquina`). Sin
 * correos: el reductor, la poda y la vista leen ese archivo y no abren `place.json`.
 *
 * Desde el sitio de la organización: `bajar({ cuenta, contenedor, credencial: { sas } | { managed: true },
 * dir, sinHilos, urlBase })` baja a `dir` con esa credencial y NO lee corridas-buzon.json, ni las integraciones de la
 * máquina, ni usa az. La SAS tiene que ser sólo de lectura (`negativaDeLectura`): cualquier otra no se usa y sale
 * `llave_con_escritura` sin un solo pedido al buzón. Con la SAS, la firma va en la consulta y sin cabecera Authorization.
 *
 * Contrato de salida:
 *   0 → bajó entero, estaba al día, o esta máquina no puede leer el buzón (sin az / sin sesión / sin rol)
 *   1 → pudo pedir permiso pero no pudo bajar (sin red, el servicio falló, contenedor inexistente, algo
 *       ilegible, llave del buzón ausente o ilegible)
 *   2 → opciones o configuración rotas (`config_rota`)
 *   3 → a medias: la pasada cortó a propósito en su tope (de tiempo, o de conversaciones) con archivos pendientes. Lo
 *       bajado queda y la pasada siguiente sigue desde ahí; `motivo` dice cuántos faltan. Sólo la línea de comandos:
 *       `bajar()` devuelve 0 en ese caso (ver `codigoDeSalida`)
 *
 * Variables (para el banco de pruebas): TYCON_MAILBOX_JSON, TYCON_MAILBOX_URL_BASE, TYCON_MAILBOX_DIR,
 * TYCON_AZ_BIN, TYCON_DOWNLOADS_LOG. Apagado desde el instalador: TYCON_NO_DOWNLOAD_RUNS=1.
 */

const fs = require('fs');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: los
// laboratorios copian carpetas sueltas de scripts/ sin scripts/setup/; ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { spawnSync } = require('child_process');
const { leerConfig, integracionBuzon, proveedorDeLaLlave, almacenDeBajadaDeLaLlave, urlBase, huellaDeCorridas, FORMA_MAQUINA, FORMA_CODIGO, FORMA_ARCHIVO, FORMA_REGISTRO, FORMA_INSTINTO, FORMA_JORNADA, FORMA_VERSION, REGISTROS, X_MS_VERSION, soltarCopia, decirSoltadas } = require('./upload-runs.js');

// el nombre del archivo de métricas de un merge, el que escribe retro-heartbeat.js
const FORMA_MERGE = /^metrics-[A-Za-z0-9._-]+\.json$/;
// una corrida en curso de una máquina (upload-runs.js → prepararEnCurso): `<historia>-<arranque>.json`
const FORMA_EN_CURSO = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/;
// la huella de la oficina de una máquina: el sha256 de su clave pública, en hexadecimal
const FORMA_HUELLA = /^[0-9a-f]{64}\.json$/;

const CASA_PIPELINE = path.join(stateDirOf(os.homedir()));
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function hoy() { return new Date().toISOString().slice(0, 10); }

function escribirAtomico(archivo, contenido) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  // el pid solo no alcanza: dos instancias del sitio en contenedores distintos tienen el mismo (1) y comparten el disco
  const tmp = `${archivo}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, contenido);
  fs.renameSync(tmp, archivo);
}

/** escribirAtomico, salvo que el archivo ya tenga ese contenido: entonces no se toca. */
function escribirSiCambio(archivo, contenido) {
  try { if (fs.readFileSync(archivo, 'utf8') === contenido) return false; } catch (_) { /* no está o no se lee: se escribe */ }
  escribirAtomico(archivo, contenido);
  return true;
}

function selloDiario(archivo, texto) {
  try { if (fs.readFileSync(archivo, 'utf8').slice(0, 10) === hoy()) return 'ya_emitido_hoy'; } catch (_) { /* primera vez */ }
  try { escribirAtomico(archivo, `${hoy()} ${texto}\n`); } catch (_) { /* se avisa igual */ }
  return 'emitido';
}

const decodificarXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Los blobs de una página de listado XML, y el marcador de la siguiente. */
function leerListado(xml) {
  const blobs = [];
  for (const m of String(xml).matchAll(/<Blob>([\s\S]*?)<\/Blob>/g)) {
    const campo = (n) => { const r = m[1].match(new RegExp(`<${n}>([^<]*)</${n}>`)); return r ? decodificarXml(r[1]) : null; };
    const nombre = campo('Name');
    if (nombre === null) continue;
    // Las fechas de creación y de última modificación, para contar re-subidas sin bajar contenido
    const fecha = (n) => { const v = campo(n); const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
    blobs.push({ nombre, largo: Number(campo('Content-Length')), md5: campo('Content-MD5') || null, etag: campo('Etag') || null, creado: fecha('Creation-Time'), modificado: fecha('Last-Modified') });
  }
  const sig = (String(xml).match(/<NextMarker>([^<]*)<\/NextMarker>/) || [])[1] || '';
  return { blobs, siguiente: decodificarXml(sig) };
}

/**
 * Un nombre que viene del buzón, listo para mostrar: los nombres los elige cualquiera con la llave de
 * escritura, así que los caracteres de control (ESC, C1, saltos) salen escapados como \uXXXX y se trunca.
 */
// DEL, controles C1 (0x7f-0x9f, incluye el CSI de un byte) y los separadores de línea U+2028/U+2029: JSON.stringify no los escapa.
const C1_Y_SEPARADORES = new RegExp('[' + String.fromCharCode(0x7f) + '-' + String.fromCharCode(0x9f) + String.fromCharCode(0x2028) + String.fromCharCode(0x2029) + ']', 'g');
function nombreMostrable(nombre) {
  const s = JSON.stringify(String(nombre)).slice(1, -1)
    .replace(C1_Y_SEPARADORES, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

/**
 * ¿El nombre de un blob es `<maquina>/<volcado, hilo o cambio>`, o `<maquina>/registros/<registro o cobertura>` (los
 * registros de frenos y escapes que cuenta el reductor)? Devuelve { maquina, archivo } (archivo
 * relativo a la carpeta de la máquina) o null. Ninguna otra subcarpeta se acepta.
 */
function formaDelNombre(nombre) {
  const partes = String(nombre).split('/');
  // Lo que se volvió a subir lleva una versión — `<maquina>/v<versión>/<corrida>` y
  // `<maquina>/registros/v<versión>/<registro>`, con la versión EXACTA; `archivo` es la ruta de siempre, sin la versión.
  if (partes.length === 4 && partes[1] === 'registros' && FORMA_MAQUINA.test(partes[0]) && FORMA_VERSION.test(partes[2]) && FORMA_REGISTRO.test(partes[3])) {
    return { maquina: partes[0], archivo: `registros/${partes[3]}`, version: partes[2] };
  }
  if (partes.length === 3 && partes[1] === 'registros' && FORMA_MAQUINA.test(partes[0]) && FORMA_REGISTRO.test(partes[2])) {
    return { maquina: partes[0], archivo: `registros/${partes[2]}`, version: null };
  }
  // un día de instintos: siempre con versión
  if (partes.length === 4 && partes[1] === 'instincts' && FORMA_MAQUINA.test(partes[0]) && FORMA_VERSION.test(partes[2]) && FORMA_INSTINTO.test(partes[3])) {
    return { maquina: partes[0], archivo: `instincts/${partes[3]}`, version: partes[2] };
  }
  // un día de horas y tokens: siempre con versión
  if (partes.length === 4 && partes[1] === 'jornadas' && FORMA_MAQUINA.test(partes[0]) && FORMA_VERSION.test(partes[2]) && FORMA_JORNADA.test(partes[3])) {
    return { maquina: partes[0], archivo: `jornadas/${partes[3]}`, version: partes[2] };
  }
  // el archivo de métricas de un merge: `<maquina>/merges/<archivo>` y, re-subido, `<maquina>/merges/v<versión>/<archivo>`
  if (partes.length === 4 && partes[1] === 'merges' && FORMA_MAQUINA.test(partes[0]) && FORMA_VERSION.test(partes[2]) && FORMA_MERGE.test(partes[3])) {
    return { maquina: partes[0], archivo: `merges/${partes[3]}`, version: partes[2] };
  }
  if (partes.length === 3 && partes[1] === 'merges' && FORMA_MAQUINA.test(partes[0]) && FORMA_MERGE.test(partes[2])) {
    return { maquina: partes[0], archivo: `merges/${partes[2]}`, version: null };
  }
  // una corrida en curso (T-501): `<maquina>/en-curso/<archivo>` y, re-subida, `<maquina>/en-curso/v<versión>/<archivo>`
  if (partes.length === 4 && partes[1] === 'en-curso' && FORMA_MAQUINA.test(partes[0]) && FORMA_VERSION.test(partes[2]) && FORMA_EN_CURSO.test(partes[3])) {
    return { maquina: partes[0], archivo: `en-curso/${partes[3]}`, version: partes[2] };
  }
  if (partes.length === 3 && partes[1] === 'en-curso' && FORMA_MAQUINA.test(partes[0]) && FORMA_EN_CURSO.test(partes[2])) {
    return { maquina: partes[0], archivo: `en-curso/${partes[2]}`, version: null };
  }
  // la huella de la oficina de la máquina: un archivo por huella, sin versiones. No es una corrida
  if (partes.length === 3 && partes[1] === 'office-keys' && FORMA_MAQUINA.test(partes[0]) && FORMA_HUELLA.test(partes[2])) {
    return { maquina: partes[0], archivo: `office-keys/${partes[2]}`, version: null };
  }
  if (partes.length === 3 && FORMA_MAQUINA.test(partes[0]) && FORMA_VERSION.test(partes[1]) && FORMA_ARCHIVO.test(partes[2])) {
    return { maquina: partes[0], archivo: partes[2], version: partes[1] };
  }
  if (partes.length !== 2) return null;
  const [maquina, archivo] = partes;
  if (!FORMA_MAQUINA.test(maquina) || !FORMA_ARCHIVO.test(archivo)) return null;
  return { maquina, archivo, version: null };
}

/**
 * Un GET con la credencial. Resuelve { status, cuerpo, cabeceras } o { error } — nunca rechaza. `cred` es el token (texto,
 * va como Bearer) o `{ sas }` (la firma va en la consulta y NO hay cabecera Authorization).
 * Con `maxBytes`, un cuerpo que lo pasa no se junta: el pedido se corta y sale `{ status, cuerpo, cortado: true }` con lo
 * que llegó hasta ahí, que nunca coincide con el largo del listado (quien llama lo cuenta como «llegó distinto»).
 */
function pedir(url, cred, timeoutMs, maxBytes) {
  return new Promise((resolve) => {
    const sas = cred && typeof cred === 'object' && cred.sas;
    const u = new URL(sas ? `${url}${url.includes('?') ? '&' : '?'}${cred.sas}` : url);
    const mod = u.protocol === 'http:' ? http : https;
    let hecho = false;
    const fin = (r) => { if (!hecho) { hecho = true; resolve(r); } };
    const headers = sas ? { 'x-ms-version': X_MS_VERSION } : { Authorization: `Bearer ${cred}`, 'x-ms-version': X_MS_VERSION };
    const req = mod.request(u, { method: 'GET', headers, timeout: timeoutMs }, (res) => {
      const trozos = [];
      let juntos = 0;
      const tope = Number.isFinite(maxBytes) && maxBytes >= 0 ? maxBytes : null;
      const cortar = () => { fin({ status: res.statusCode, cuerpo: Buffer.concat(trozos), cabeceras: res.headers, cortado: true }); req.destroy(); };
      if (tope !== null && Number(res.headers['content-length']) > tope) { cortar(); return; }
      res.on('data', (c) => {
        if (hecho) return;
        juntos += c.length;
        if (tope !== null && juntos > tope) { cortar(); return; }
        trozos.push(c);
      });
      res.on('end', () => fin({ status: res.statusCode, cuerpo: Buffer.concat(trozos), cabeceras: res.headers }));
      res.on('error', (e) => fin({ error: e }));
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (e) => fin({ error: e }));
    req.end();
  });
}

/**
 * Por qué una máquina no lee un buzón de otro proveedor: su conector no sabe bajarlo (o ninguno lo atiende), o es uno de
 * los informes de mantenimiento, que leen sólo Azure con la sesión de az. Ese buzón lo lee el sitio de la organización.
 */
const noSoportado = (proveedor) => `la llave de esta máquina es de un buzón «${proveedor}», que lee el sitio de la organización: desde una máquina, esto sólo sabe leer Azure Blob Storage o un buzón cuyo conector sabe bajar (no se pidió nada a la red)`;
// los dos informes a mano (re-subidas y Node del arnés) leen sólo Azure Blob Storage, aunque el conector de ese buzón sepa
// bajar: el otro texto ofrecía justo lo que el conector ya hace
const noSoportadoEnInformes = (proveedor) => `la llave de esta máquina es de un buzón «${proveedor}»: los informes de re-subidas y del Node del arnés sólo leen Azure Blob Storage. Ese buzón lo lee el sitio de la organización, y la bajada de siempre (sin opciones) también desde esta máquina (no se pidió nada a la red)`;

/** El token de storage con la sesión de az que ya existe. { token } o { estado, motivo }. Nunca pregunta. */
function tokenDeAz(tenant) {
  const bin = process.env.TYCON_AZ_BIN || 'az';
  const args = ['account', 'get-access-token', '--resource', 'https://storage.azure.com/', '--query', 'accessToken', '-o', 'tsv'];
  if (tenant) args.push('--tenant', tenant);
  const r = spawnSync(bin, args, { windowsHide: true, encoding: 'utf8', timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AZURE_CORE_NO_COLOR: '1', AZURE_CORE_ONLY_SHOW_ERRORS: '1' } });
  if (r.error && r.error.code === 'ENOENT') return { estado: 'sin_az', motivo: `no hay az en esta máquina (${bin}): el buzón sólo lo leen quienes tienen el rol de lectura, con su sesión de az` };
  if (r.error) return { estado: 'sin_sesion', motivo: `az no respondió (${r.error.code || r.error.message}): no se pide un login desde acá` };
  const token = String(r.stdout || '').trim();
  if (r.status !== 0 || !token) {
    const err = String(r.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean)[0] || `salió ${r.status}`;
    return { estado: 'sin_sesion', motivo: `az no tiene una sesión que sirva para el buzón (${err.slice(0, 160)}): no se pide un login desde acá` };
  }
  return { token };
}

/**
 * El listado entero del contenedor, paginado. { blobs } o { estado, motivo } (con `permiso: true` si es falta del rol).
 * Lo usan la bajada y el informe de re-subidas: los dos leen el buzón de la misma forma.
 */
async function listarTodo(base, token, cfg, prefijo = '') {
  const blobs = [];
  let marcador = '';
  for (let vuelta = 0; vuelta < 1000; vuelta++) {
    const url = `${base}?restype=container&comp=list&maxresults=5000${prefijo ? `&prefix=${encodeURIComponent(prefijo)}` : ''}${marcador ? `&marker=${encodeURIComponent(marcador)}` : ''}`;
    const r = await pedir(url, token, 60000);
    if (r.error) return { estado: 'sin_red', motivo: `sin red o sin respuesta del buzón al listar (${r.error.code || r.error.message}): no se bajó nada` };
    if (r.status === 401 || r.status === 403) return { permiso: true, motivo: `esta cuenta de az no tiene el rol de lectura sobre el buzón (${r.status}): sólo lo lee quien fue autorizado` };
    if (r.status === 404) return { estado: 'sin_contenedor', motivo: `el contenedor ${cfg.contenedor} no existe en ${cfg.cuenta} (404)` };
    if (r.status !== 200) return { estado: 'servicio_fallo', motivo: `el buzón contestó ${r.status} al listar: no se bajó nada` };
    const cuerpo = r.cuerpo.toString('utf8');
    // un 200 que no es un listado (la página de un proxy, una respuesta cortada) no es «el buzón está vacío»
    if (!/<EnumerationResults[\s>]/.test(cuerpo)) return { estado: 'servicio_fallo', motivo: 'el buzón contestó 200 al listar con algo que no es un listado: no se bajó nada' };
    const pagina = leerListado(cuerpo);
    blobs.push(...pagina.blobs);
    if (!pagina.siguiente) return { blobs };
    marcador = pagina.siguiente;
  }
  // 🔴 mil páginas y todavía hay más: el listado no está entero, y un listado a medias no se baja como si lo fuera
  return { estado: 'servicio_fallo', motivo: 'el listado del buzón pasó las 1000 páginas sin terminar: no se bajó nada' };
}

// La versión del arnés que trae «nombre nuevo por subida». Una máquina que declara en su place.json una
// versión igual o posterior está lista para que la política del buzón pase a «sólo crear».
const VERSION_SOLO_CREAR = '2026.10.15.33';
const DIAS_AUSENTE = 14;

/** Compara dos versiones `AAAA.MM.DD.N` por sus números. */
function compararVersiones(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** El tipo de un blob para el informe: por su forma, nunca por su máquina. */
// cada tipo que puede devolver tipoDelBlob tiene su cuenta en los informes: uno sin cuenta los hacía caer (T-598)
const TIPOS_DE_BLOB = ['registros', 'volcado', 'hilo', 'cambio', 'huella', 'instintos', 'jornadas', 'en-curso', 'ignorado'];

function tipoDelBlob(forma) {
  if (!forma) return 'ignorado';
  if (forma.archivo.startsWith('registros/')) return 'registros';
  if (forma.archivo.startsWith('instincts/')) return 'instintos';
  if (forma.archivo.startsWith('jornadas/')) return 'jornadas';
  if (forma.archivo.startsWith('office-keys/')) return 'huella';
  if (forma.archivo.startsWith('en-curso/')) return 'en-curso';
  if (forma.archivo.endsWith('.hilo.jsonl.gz')) return 'hilo';
  if (forma.archivo.endsWith('.cambio.json.gz')) return 'cambio';
  return 'volcado';
}

/**
 * --overwrites-report: cuántos blobs del buzón fueron re-escritos (última modificación más de 1 s
 * después de la creación), por tipo y por máquina CON SU ALIAS, y si cada máquina está lista para «sólo crear» según el
 * place.json más nuevo del espejo. Sólo LISTA: no baja contenido, no escribe el espejo ni sellos. El resultado es un
 * objeto propio, sin `ignorados_nombres` ni motivos que nombren blobs: los nombres traen la máquina, que se llama como
 * una persona. Sin az, sin sesión o sin el rol: exit 0 y «no medido», como la bajada.
 */
async function informeDeReescrituras(opts = {}) {
  const res = { estado: null, motivo: null, codigo: null };
  const fin = (codigo, estado, motivo) => { res.codigo = codigo; res.estado = estado; if (motivo) res.motivo = motivo; return { codigo, res }; };
  const dirBuzon = path.resolve(process.env.TYCON_MAILBOX_DIR || path.join(CASA_PIPELINE, 'corridas-buzon'));
  for (const llave of ['mailbox', 'ado']) {
    const integ = integracionBuzon(llave);
    if (integ.error) return fin(2, 'config_rota', integ.error);
    if (!integ.prendida) return fin(0, 'apagado', integ.apagada);
    // la llave de otro proveedor se mira con el buzón prendido y antes que Azure DevOps (que esta máquina no necesita)
    if (llave === 'mailbox' && proveedorDeLaLlave()) return fin(1, 'no_soportado', noSoportadoEnInformes(proveedorDeLaLlave()));
  }
  const lc = leerConfig(['cuenta', 'contenedor', 'tenant']);
  if (!lc.cfg) return fin(1, lc.estado, lc.motivo);
  const { cfg } = lc;
  const tk = tokenDeAz(cfg.tenant.trim());
  if (!tk.token) return fin(0, 'no_medido', tk.motivo);
  const ls = await listarTodo(`${urlBase(cfg)}/${encodeURIComponent(cfg.contenedor)}`, tk.token, cfg);
  if (ls.permiso) return fin(0, 'no_medido', ls.motivo);
  if (ls.estado) return fin(1, ls.estado, ls.motivo);
  let aliasDeNombre;
  try { ({ aliasDeNombre } = require('../nightly/dashboard/reducer.js')); }
  catch (e) { return fin(1, 'sin_reductor', `no se pudo cargar el alias de las máquinas (scripts/nightly/dashboard/reducer.js: ${e.code || e.name})`); }

  // sin una de las dos fechas, el blob es «no medido» —nunca «no re-escrito»—, y se cuenta aparte
  const cuenta = () => ({ blobs: 0, reescritos: 0, sin_fecha_de_creacion: 0, sin_fecha_de_modificacion: 0 });
  const sumar = (c, b) => {
    c.blobs += 1;
    if (b.creado === null) c.sin_fecha_de_creacion += 1;
    else if (b.modificado === null) c.sin_fecha_de_modificacion += 1;
    else if (b.modificado - b.creado > 1000) c.reescritos += 1;
  };
  const total = cuenta();
  const porTipo = Object.fromEntries(TIPOS_DE_BLOB.map((t) => [t, cuenta()]));
  const porMaquina = new Map();
  for (const b of ls.blobs) {
    const forma = formaDelNombre(b.nombre);
    sumar(total, b);
    sumar(porTipo[tipoDelBlob(forma)], b);
    if (!forma) continue;
    if (!porMaquina.has(forma.maquina)) porMaquina.set(forma.maquina, { ...cuenta(), ultima: null });
    const m = porMaquina.get(forma.maquina);
    sumar(m, b);
    const t = b.modificado !== null ? b.modificado : b.creado;
    if (t !== null && (m.ultima === null || t > m.ultima)) m.ultima = t;
  }
  const ahora = Date.now();
  const maquinas = [];
  const ausentes = [];
  for (const [nombre, m] of porMaquina) {
    const alias = aliasDeNombre(nombre);
    let version = null;
    let versionDia = null;
    let harnessNode;   // undefined: el place.json no trae la clave (una versión anterior a la que trae el Node propio)
    let bmad7 = filaBmad7(null);
    try {
      const place = JSON.parse(fs.readFileSync(path.join(dirBuzon, nombre, 'registros', 'place.json'), 'utf8'));
      const v = place && place.install && place.install.version;
      version = typeof v === 'string' && /^\d{4}\.\d{2}\.\d{2}\.\d{1,4}$/.test(v) ? v : null;
      versionDia = place && typeof place.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(place.day) ? place.day : null;
      const hn = place && place.install && place.install.harness_node;
      if (hn && typeof hn === 'object') harnessNode = { own: typeof hn.own === 'boolean' ? hn.own : null, major: Number.isInteger(hn.major) ? hn.major : null };
      bmad7 = filaBmad7(place);
    } catch (_) { /* sin place.json en el espejo: no medido */ }
    const lista = version === null ? 'no medido' : (compararVersiones(version, VERSION_SOLO_CREAR) >= 0 ? 'sí' : 'no');
    const ultima = m.ultima === null ? null : new Date(m.ultima).toISOString().slice(0, 10);
    const fila = { alias, blobs: m.blobs, reescritos: m.reescritos, sin_fecha_de_creacion: m.sin_fecha_de_creacion, sin_fecha_de_modificacion: m.sin_fecha_de_modificacion, ultima_subida: ultima, version, version_dia: versionDia, lista };
    // sólo para --harness-node-report (no sale en este informe): si el place.json declara el Node del arnés
    Object.defineProperty(fila, 'harnessNode', { value: harnessNode, enumerable: false });
    // sólo para --bmad7-report (no sale en este informe): si la máquina puede correr BMAD 7
    Object.defineProperty(fila, 'bmad7', { value: bmad7, enumerable: false });
    maquinas.push(fila);
    if (m.ultima === null || ahora - m.ultima > DIAS_AUSENTE * 86400000) ausentes.push(alias);
  }
  maquinas.sort((a, b) => (a.alias < b.alias ? -1 : 1));
  ausentes.sort();
  Object.assign(res, {
    blobs: total.blobs, reescritos: total.reescritos, sin_fecha_de_creacion: total.sin_fecha_de_creacion, sin_fecha_de_modificacion: total.sin_fecha_de_modificacion, ignorados: porTipo.ignorado.blobs,
    por_tipo: porTipo, maquinas, ausentes, version_solo_crear: VERSION_SOLO_CREAR, dias_ausente: DIAS_AUSENTE,
  });
  if (opts.log) opts.log(`informe de re-subidas: ${total.blobs} blob(s), ${total.reescritos} re-escrito(s), ${total.sin_fecha_de_creacion + total.sin_fecha_de_modificacion} sin fecha de creación o de modificación (no medido) · ${maquinas.length} máquina(s), ${maquinas.filter((x) => x.lista === 'sí').length} lista(s) para «sólo crear», ${ausentes.length} ausente(s) hace más de ${DIAS_AUSENTE} días`);
  return fin(0, 'medido');
}

/**
 * Si una máquina puede correr BMAD 7, de su place.json: `{ variante, uv, python311, lista, falta }`. `lista` es «sí» con
 * uv y un Python 3.11 o más, «no» si falta alguno (`falta` dice cuál), «no medido» si el place.json no trae el bloque
 * `bmad` (una versión anterior) o trae valores con otra forma: un dato que no se entiende no se muestra.
 */
function filaBmad7(place) {
  const b = place && place.bmad;
  const noMedido = { variante: null, uv: null, python311: null, lista: 'no medido', falta: null };
  if (!b || typeof b !== 'object') return noMedido;
  const variante = b.variant === '6' || b.variant === '7' ? b.variant : (b.variant === null ? null : undefined);
  const uv = b.uv === null || (typeof b.uv === 'string' && /^\d+\.\d+\.\d+$/.test(b.uv)) ? b.uv : undefined;
  const python311 = b.python311 === null || typeof b.python311 === 'boolean' ? b.python311 : undefined;
  if (variante === undefined || uv === undefined || python311 === undefined) return noMedido;
  const falta = uv === null ? 'uv' : (python311 === false ? 'Python 3.11' : null);
  const lista = falta ? 'no' : (python311 === true ? 'sí' : 'no medido');
  return { variante, uv, python311, lista, falta };
}

/**
 * --bmad7-report: qué máquinas pueden pasar a BMAD 7 (uv y un Python 3.11 o más) y cuáles ya la tienen, de su place.json
 * más nuevo. Sólo LISTA el buzón, como --harness-node-report (sin az, sin sesión o sin rol: salida 0 y «no medido»). Las
 * que no subieron nada en 14 días van aparte, como ausentes.
 */
async function informeBmad7(opts = {}) {
  const base = await informeDeReescrituras(opts.log ? Object.assign({}, opts, { log: null }) : opts);
  const r = base.res;
  if (r.estado !== 'medido') return base;
  const ausentes = new Set(r.ausentes);
  const maquinas = r.maquinas.filter((x) => !ausentes.has(x.alias)).map((x) => ({ alias: x.alias, ultima_subida: x.ultima_subida, ...(x.bmad7 || filaBmad7(null)) }));
  const res = {
    estado: 'medido', motivo: null, codigo: 0, maquinas, ausentes: [...ausentes],
    listas: maquinas.filter((x) => x.lista === 'sí').length,
    con_la_7: maquinas.filter((x) => x.variante === '7').length,
    les_falta: maquinas.filter((x) => x.lista === 'no').map((x) => ({ alias: x.alias, falta: x.falta })),
    no_medidas: maquinas.filter((x) => x.lista === 'no medido').map((x) => x.alias),
    dias_ausente: DIAS_AUSENTE,
  };
  if (opts.log) opts.log(`informe de BMAD 7: ${maquinas.length} máquina(s) presente(s), ${res.listas} lista(s), ${res.con_la_7} con la 7, ${res.les_falta.length} con algo que falta, ${res.no_medidas.length} sin medir`);
  return { codigo: 0, res };
}

/**
 * --harness-node-report: ¿todas las máquinas ya corren una versión del arnés con
 * su Node propio? Es la medición que decide cuándo sacar Node 22 de la CI pública. Por máquina, con su alias: «sí» si su
 * place.json más nuevo es de una versión que trae el Node propio, «no» si es de una anterior, «no medido» sin place.json.
 * Esa versión se reconoce por lo que su place.json declara: desde esa versión, `install` trae la clave
 * `harness_node` (el número de versión lo pone el merge). Aparte, informativo y sin cambiar
 * el criterio, cuántas declaran que corren con el Node del PATH. Las que no subieron nada en 14 días van aparte, como
 * ausentes; `todas` es true sólo si ninguna presente dice «no» ni «no medido». Sólo LISTA el buzón, como
 * --overwrites-report (sin az, sin sesión o sin rol: salida 0 y «no medido»).
 */
async function informeNodePropio(opts = {}) {
  const base = await informeDeReescrituras(opts.log ? Object.assign({}, opts, { log: null }) : opts);
  const r = base.res;
  if (r.estado !== 'medido') return base;
  const ausentes = new Set(r.ausentes);
  const maquinas = r.maquinas.map((x) => {
    const lista = x.version === null ? 'no medido' : (x.harnessNode !== undefined ? 'sí' : 'no');
    return { alias: x.alias, version: x.version, version_dia: x.version_dia, ultima_subida: x.ultima_subida, lista, con_el_del_path: x.harnessNode ? x.harnessNode.own === false : null, node_mayor: x.harnessNode ? x.harnessNode.major : null };
  });
  const presentes = maquinas.filter((x) => !ausentes.has(x.alias));
  const res = {
    estado: 'medido', motivo: null, codigo: 0,
    maquinas: presentes, ausentes: [...ausentes],
    con_el_del_path: presentes.filter((x) => x.con_el_del_path === true).length,
    todas: presentes.length > 0 && presentes.every((x) => x.lista === 'sí'),
    dias_ausente: DIAS_AUSENTE,
  };
  if (opts.log) opts.log(`informe del Node del arnés: ${presentes.length} máquina(s) presente(s), ${presentes.filter((x) => x.lista === 'sí').length} con la versión que trae el Node propio, ${presentes.filter((x) => x.lista === 'no').length} sin ella, ${presentes.filter((x) => x.lista === 'no medido').length} sin medir · con el del PATH: ${res.con_el_del_path} · ${res.ausentes.length} ausente(s) · todas: ${res.todas ? 'sí' : 'no'}`);
  return { codigo: 0, res };
}

/**
 * Qué carpeta vieja del espejo es la historia de qué carpeta nueva. Cada máquina sube
 * a `<nombre>-<código>` y declara en su `registros/place.json` `folder.previous_folder` (la carpeta anterior) y
 * `folder.moved_on` (el día de la mudanza). Una vieja se UNE a su nueva sólo si exactamente UNA carpeta la declara y la
 * vieja no recibió nada después de esa mudanza (ni un volcado con fecha posterior, ni un place.json de un día posterior).
 * Si la declaran dos o más (dos máquinas con el mismo nombre, o un código regenerado) queda `compartida`; si siguió
 * recibiendo (otra máquina con el mismo nombre que todavía no actualizó), `siguio_recibiendo`: ninguna de las dos se une,
 * y las ve sólo quien mantiene. Una carpeta que nadie declara no aparece (sigue siendo una máquina como hoy). Las carpetas
 * cuyo código se regeneró van en `regeneradas`. Sin correos ni rutas: sólo nombres de carpeta y días. Sólo lee; lo que no
 * se puede leer no declara nada. Es LA definición de la regla: el reductor, la poda y la vista leen el archivo que deja
 * la bajada (`.carpetas-de-maquina.json`), y el sitio (`people.js`) llama a esta función.
 */
const DIA = /^\d{4}-\d{2}-\d{2}$/;
// un texto que viene del place.json de OTRA máquina: sin controles ni separadores de línea, y acotado
// (armada con fromCharCode: escritos literales en el fuente, los separadores de línea cortan la expresión)
const NO_IMPRIMIBLES = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}-${String.fromCharCode(0x9f)}${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]`, 'g');
const textoAjeno = (s) => String(s || '').replace(NO_IMPRIMIBLES, ' ').trim().slice(0, 120);
function carpetasDeMaquina(espejoDir, opts = {}) {
  // ningún día de un place.json puede ser posterior a hoy (con un día de margen por los husos horarios): con un día a
  // futuro, la vieja «nunca seguiría recibiendo» y quedaría unida a quien la declara (segunda vuelta de seguridad)
  const limite = new Date(Date.parse(`${opts.hoy || new Date().toISOString().slice(0, 10)}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const out = { schema: 1, carpetas: {}, regeneradas: {}, no_leidas: [] };
  let nombres = [];
  // 🔴 «No pude mirar el espejo» no es «no hay uniones»: sale `no_medido` y no se escribe el archivo (pase de fallos
  //    silenciosos). Un espejo que todavía no existe sí es «nada que unir».
  try { nombres = fs.readdirSync(espejoDir, { withFileTypes: true }).filter((e) => e.isDirectory() && FORMA_MAQUINA.test(e.name)).map((e) => e.name); }
  catch (e) { if (e.code === 'ENOENT') return out; return { ...out, no_medido: `el espejo del buzón no se pudo listar (${e.code || 'error'})` }; }
  const existe = new Set(nombres);
  const leerPlace = (n) => {
    try { return JSON.parse(fs.readFileSync(path.join(espejoDir, n, 'registros', 'place.json'), 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') out.no_leidas.push({ carpeta: n, motivo: e instanceof SyntaxError ? 'place.json no es JSON válido' : `place.json no se pudo leer (${e.code || 'error'})` }); return null; }
  };
  // 🔴 Una declaración vale sólo con forma: el buzón lo escribe cualquiera con la llave. La carpeta que
  //    declara es EXACTAMENTE `<vieja>-<código de 8 hexadecimales>` (la que arma upload-runs.js), la mudanza es una fecha
  //    real y no posterior al día de su place.json, y la vieja no es a su vez una carpeta que declara (no hay cadenas ni
  //    ciclos). Sin eso una máquina podría declarar como suya la carpeta con código de otra y quedarse con sus corridas.
  const fechaReal = (f) => DIA.test(String(f)) && new Date(`${f}T00:00:00Z`).toISOString().slice(0, 10) === f;
  const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declarantes = new Map();   // carpeta nueva → { vieja, desde, reemplaza: [carpetas con código anteriores] }
  for (const n of nombres) {
    const p = leerPlace(n);
    const f = p && p.folder;
    if (!f || typeof f !== 'object' || f.name !== n || !FORMA_CODIGO.test(String(f.code))) continue;
    const vieja = f.previous_folder;
    if (typeof vieja !== 'string' || !FORMA_MAQUINA.test(vieja) || n !== `${vieja}-${f.code}`) continue;
    if (!fechaReal(f.moved_on) || !fechaReal(p.day) || f.moved_on > p.day || p.day > limite) continue;
    const regenerada = f.code_regenerated && typeof f.code_regenerated === 'object' && fechaReal(f.code_regenerated.on) ? f.code_regenerated : null;
    if (regenerada) out.regeneradas[n] = { on: regenerada.on, reason: textoAjeno(regenerada.reason) };
    // un código regenerado nombra las carpetas con código anteriores de la misma máquina (de su registro de subidas):
    // sólo si de verdad se regeneró el día de su mudanza, sólo las del mismo nombre base, y nunca ella misma
    const mismaBase = new RegExp(`^${escapar(vieja)}-[0-9a-f]{8}$`);
    const reemplaza = regenerada && regenerada.on === f.moved_on && Array.isArray(f.superseded_folders)
      ? f.superseded_folders.filter((s) => typeof s === 'string' && s !== n && mismaBase.test(s)) : [];
    // la huella de lo que la máquina subió a cada carpeta que declara (tercera vuelta de seguridad)
    const huellas = f.superseded_runs_sha256 && typeof f.superseded_runs_sha256 === 'object' ? f.superseded_runs_sha256 : {};
    declarantes.set(n, { vieja, desde: f.moved_on, reemplaza, huella: f.previous_runs_sha256, huellas });
  }
  const declaraciones = new Map();   // vieja → [{ nueva, desde }]
  const reemplazos = new Map();      // carpeta con código anterior → [{ nueva, desde }]
  for (const [n, d] of declarantes) {
    if (!declarantes.has(d.vieja)) {   // una carpeta que declara su propia vieja no es la vieja de nadie
      if (!declaraciones.has(d.vieja)) declaraciones.set(d.vieja, []);
      declaraciones.get(d.vieja).push({ nueva: n, desde: d.desde, huella: d.huella });
    }
    for (const s of d.reemplaza) {
      if (!reemplazos.has(s)) reemplazos.set(s, []);
      reemplazos.get(s).push({ nueva: n, desde: d.desde, huella: d.huellas[s] });
    }
  }
  // lo último que recibió una carpeta: el día más nuevo de sus volcados (por su nombre) y de su place.json. null si no se
  // pudo mirar: entonces no se puede afirmar que no recibió nada, y la vieja no se une.
  const ultimoDia = (n) => {
    let ultimo = '';
    try {
      for (const a of fs.readdirSync(path.join(espejoDir, n))) {
        const m = /(\d{4}-\d{2}-\d{2})T\d{4}/.exec(a);
        if (m && a.endsWith('.json') && m[1] > ultimo) ultimo = m[1];
      }
    } catch (e) { out.no_leidas.push({ carpeta: n, motivo: `la carpeta no se pudo listar (${e.code || 'error'})` }); return null; }
    const p = leerPlace(n);
    if (p && DIA.test(String(p.day)) && p.day > ultimo) ultimo = p.day;
    return ultimo;
  };
  // la misma regla para la carpeta vieja de nombre y para la carpeta con código que reemplazó un código regenerado
  const unir = (vieja, ds) => {
    if (!existe.has(vieja) || out.carpetas[vieja]) return;
    const desde = ds.map((d) => d.desde).sort()[0];
    if (ds.length > 1) { out.carpetas[vieja] = { estado: 'compartida', nueva: null, declarantes: ds.length, desde }; return; }
    const ultimo = ultimoDia(vieja);
    if (ultimo === null) return;   // no se pudo mirar: no se une (queda en no_leidas, y la carpeta se cuenta sola, como hoy)
    // 🔴 La unión pide además la HUELLA de las corridas que la máquina subió a la vieja (de su registro de subidas; la
    //    llave no deja listar el buzón, así que nadie más la sabe): si no coincide con lo que hay en la carpeta, la
    //    carpeta tiene corridas que esa máquina no subió — no se une, y cuenta como una máquina propia, como la que
    //    siguió recibiendo.
    let nombres = [];
    try { nombres = fs.readdirSync(path.join(espejoDir, vieja)); } catch (_) { nombres = null; }
    const coincide = nombres !== null && typeof ds[0].huella === 'string' && ds[0].huella === huellaDeCorridas(nombres);
    const estado = ultimo > desde || !coincide ? 'siguio_recibiendo' : 'unida';
    out.carpetas[vieja] = { estado, nueva: estado === 'unida' ? ds[0].nueva : null, declarantes: 1, desde };
  };
  for (const [vieja, ds] of [...declaraciones].sort((a, b) => (a[0] < b[0] ? -1 : 1))) unir(vieja, ds);
  for (const [vieja, ds] of [...reemplazos].sort((a, b) => (a[0] < b[0] ? -1 : 1))) unir(vieja, ds);
  return out;
}

/** Deja la unión en el espejo: `.carpetas-de-maquina.json`. Devuelve null si pudo, o el motivo. */
function escribirCarpetasDeMaquina(espejoDir, aMedias = null) {
  const u = carpetasDeMaquina(espejoDir);
  // sin poder mirar el espejo no se escribe: un archivo con cero uniones pisaría uno bueno y diría «medidas»
  if (u.no_medido) return `no se escribió .carpetas-de-maquina.json: ${u.no_medido}`;
  // una carpeta vieja con un archivo que no bajó tiene una huella que no se puede confiar: queda la unión anterior
  const tocada = aMedias ? Object.keys(u.carpetas).find((v) => aMedias.has(v)) : null;
  if (tocada) return `no se escribió .carpetas-de-maquina.json: la carpeta ${tocada} no bajó entera (queda la anterior)`;
  // sólo si cambió: se escribe en cada pasada, y en el disco montado del sitio cada escritura son varias aperturas (A48)
  try { escribirSiCambio(path.join(espejoDir, '.carpetas-de-maquina.json'), `${JSON.stringify(u, null, 1)}\n`); return null; }
  catch (e) { return `no se pudo escribir .carpetas-de-maquina.json (${e.code || 'error'})`; }
}

/**
 * ¿Esta SAS es SÓLO de lectura? null si sí; si no, el motivo. Es el chequeo de `negativaDeLaLlave` de la
 * subida, al revés: se acepta sólo una SAS de CONTENEDOR (`sr=c`, sin `ss`/`srt`), con permisos dentro de leer y listar
 * y con listar (`sp` ⊆ {r, l}, con `l`), atada a una política guardada (`si`) y no vencida (`se`). Lista blanca: una
 * letra nueva de permiso que no conocemos tampoco pasa.
 */
function negativaDeLectura(sas, ahora = Date.now()) {
  const p = new URLSearchParams(String(sas || '').replace(/^\?/, ''));
  // un parámetro repetido no se puede juzgar: este chequeo lee el primero y el servicio podría leer otro
  const claves = [...p.keys()];
  if (claves.length !== new Set(claves).size) return 'la SAS del buzón repite un parámetro: no se puede saber qué permite';
  if (!p.get('sig')) return 'la SAS del buzón no trae firma (sig): no es una llave';
  if (p.has('ss') || p.has('srt')) return 'la SAS del buzón es de CUENTA (ss/srt): sólo se acepta una SAS de contenedor';
  if (p.get('sr') !== 'c') return 'la SAS del buzón no es de contenedor (sr=c)';
  const sp = p.get('sp') || '';
  if (!sp || /[^rl]/.test(sp) || !sp.includes('l')) return /^[racwdxltmeopi]{1,16}$/.test(sp)
    ? `la SAS del buzón permite más que leer y listar, o no lista («${sp}»): no se usa`
    : 'la SAS del buzón trae en «sp» algo que no son permisos (el valor no se muestra): no se usa';
  if (!p.get('si')) return 'la SAS del buzón no está atada a una política guardada (si): no se puede revocar sin rotar la cuenta';
  const se = Date.parse(p.get('se') || '');
  if (!Number.isFinite(se) || se <= ahora) return 'la SAS del buzón venció (se)';
  return null;
}

// ── el sitio con las conversaciones prendidas: los resúmenes y la poda del espejo ───────────────────────────────
// El tope de lo que se pide al buzón, por tipo de archivo: el mismo con el que después se abre (changes.js:
// TOPE_HILO_DESCOMPRIMIDO y TOPE_JSON_DESCOMPRIMIDO). Lo comprimido nunca pesa menos que una parte de lo abierto, así que
// un archivo que pasa ese tope en el listado no se podría leer nunca: pedirlo sólo junta memoria. La llave de las máquinas
// sólo crea, pero crea lo que quiera; sin esto, un volcado o un registro de 5 GB se pedía entero.
const TOPE_BAJADA_HILO = 512 * 1024 * 1024;
const TOPE_BAJADA_OTRO = 64 * 1024 * 1024;
/** El tope de bajada de un archivo del buzón, por su nombre dentro de la carpeta de la máquina. */
const topeDeBajada = (archivo) => (/\.hilo\.jsonl\.gz$/.test(String(archivo)) ? TOPE_BAJADA_HILO : TOPE_BAJADA_OTRO);
const mbDe = (n) => Math.round(n / 1048576);
// Lo que se pide A LA VEZ, sumando el largo del listado de cada archivo en vuelo (A44). El tope de cada archivo no
// alcanza: la pasada baja de a 8, y ocho volcados de 60 MB son casi 500 MB juntándose en memoria fuera del techo del hilo
// del sitio. Un archivo que solo pasa este tope se pide cuando no vuela ningún otro: el tope ordena, no deja afuera.
const TOPE_EN_VUELO = 128 * 1024 * 1024;
// las dos partes de una corrida que pesan (su conversación y su cambio de git), por el nombre del archivo en el espejo
const PARTE_DE_CORRIDA = /^(.+)\.(hilo\.jsonl|cambio\.json)\.gz$/;
/** El resumen que el sitio guardó de una corrida (dashboard/runs.js → resumirEspejo), o null. `volcado`: su ruta local. */
function leerResumenDe(volcado, tope) {
  try {
    const ch = require('../nightly/dashboard/changes.js');
    const r = JSON.parse(ch.abrirGz(ch.rutaDeResumen(volcado), tope || ch.TOPE_JSON_DESCOMPRIMIDO).toString('utf8'));
    return r && r.v === 1 ? r : null;
  } catch (e) {
    if (e.code !== 'ENOENT') process.stderr.write(`bajar-corridas: el resumen de ${path.basename(volcado)} no se pudo leer (${e.code || e.message}): se vuelve a bajar\n`);
    return null;
  }
}

/**
 * Borra del espejo las corridas que ya no están en el buzón: su volcado, su conversación, su cambio y su resumen (éste
 * queda mientras el volcado de su corrida esté en el buzón). Sólo en las carpetas con forma de máquina, sólo esos
 * archivos: los registros de una máquina y lo demás del espejo no se tocan. Devuelve cuántos borró.
 */
/**
 * Los archivos de los merges del espejo (`<maquina>/merges/metrics-*.json`, de todas las máquinas) a `destino`, uno por
 * merge: dos máquinas que mandaron el mismo merge dejan el que trae vueltas y, entre iguales, el más nuevo
 * (merge-metrics.js `unoPorMerge`). Uno que no es un archivo 2.0 válido se cuenta en `invalidos` y no se copia: se
 * valida ANTES de elegir, así uno roto con más vueltas no le gana al legítimo del mismo merge.
 */
function mergesDelEspejo(dirBuzon, destino) {
  const { unoPorMerge } = require('../lib/merge-metrics.js');
  const { validate } = require('../lib/dashboard-metrics.js');
  const items = [];
  let invalidos = 0;
  for (const maquina of fs.readdirSync(dirBuzon, { withFileTypes: true }).filter((e) => e.isDirectory() && FORMA_MAQUINA.test(e.name)).map((e) => e.name)) {
    const dir = path.join(dirBuzon, maquina, 'merges');
    let fs_ = [];
    try { fs_ = fs.readdirSync(dir).filter((f) => FORMA_MERGE.test(f)); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const f of fs_) {
      const cuerpo = fs.readFileSync(path.join(dir, f));
      let doc;
      try { doc = JSON.parse(cuerpo.toString('utf8')); } catch (_) { invalidos += 1; continue; }
      const v = doc && typeof doc === 'object' ? validate(doc) : null;
      if (!v || v.legacy || !v.ok) { invalidos += 1; continue; }
      items.push({ doc, f, cuerpo });
    }
  }
  const { elegidos, repetidos } = unoPorMerge(items);
  fs.mkdirSync(destino, { recursive: true });
  for (const e of elegidos) escribirAtomico(path.join(destino, e.f), e.cuerpo);
  return { bajados: elegidos.length, repetidos, ...(invalidos ? { invalidos } : {}) };
}

function podarEspejo(dirBuzon, listado, log) {
  const CORRIDA = /^(.+)\.(json|hilo\.jsonl\.gz|cambio\.json\.gz|resumen\.json\.gz)$/;
  const listados = new Set();
  const volcados = new Set();
  const huellasListadas = new Set();
  for (const b of listado) {
    const f = formaDelNombre(b.nombre);
    if (f && f.archivo.startsWith('office-keys/')) huellasListadas.add(`${f.maquina}/${f.archivo}`);
    if (!f || f.archivo.startsWith('registros/') || f.archivo.startsWith('office-keys/')) continue;
    listados.add(`${f.maquina}/${f.archivo}`);
    const m = CORRIDA.exec(f.archivo);
    if (m && m[2] === 'json') volcados.add(`${f.maquina}/${m[1]}`);
  }
  let n = 0;
  let carpetas = [];
  try { carpetas = fs.readdirSync(dirBuzon, { withFileTypes: true }).filter((e) => e.isDirectory() && FORMA_MAQUINA.test(e.name)).map((e) => e.name); }
  catch (e) { if (e.code !== 'ENOENT') log(`no se pudo podar el espejo (${e.code || e.message})`); return 0; }
  for (const maquina of carpetas) {
    let archivos = [];
    try { archivos = fs.readdirSync(path.join(dirBuzon, maquina), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name); }
    catch (e) { log(`no se pudo podar ${maquina} (${e.code || e.message})`); continue; }
    for (const f of archivos) {
      const m = CORRIDA.exec(f);
      if (!m) continue;
      const queda = m[2] === 'resumen.json.gz' ? volcados.has(`${maquina}/${m[1]}`) : listados.has(`${maquina}/${f}`);
      if (queda) continue;
      try { fs.rmSync(path.join(dirBuzon, maquina, f), { force: true }); n += 1; }
      catch (e) { log(`no se pudo podar ${maquina}/${f} (${e.code || e.message})`); }
    }
    // una huella borrada del buzón sale del espejo: es lo que destraba un conflicto causado por una huella ajena
    // (con un listado vacío no: un buzón vacío de golpe es más probable que sea un error que una limpieza total)
    let huellas = [];
    try { if (listado.length) huellas = fs.readdirSync(path.join(dirBuzon, maquina, 'office-keys')); }
    catch (e) { if (e.code !== 'ENOENT') log(`no se pudo podar las huellas de ${maquina} (${e.code || e.message})`); }
    for (const f of huellas) {
      if (huellasListadas.has(`${maquina}/office-keys/${f}`)) continue;
      try { fs.rmSync(path.join(dirBuzon, maquina, 'office-keys', f), { force: true }); n += 1; }
      catch (e) { log(`no se pudo podar ${maquina}/office-keys/${f} (${e.code || e.message})`); }
    }
  }
  if (n) log(`el espejo borró ${n} archivo(s) de ejecuciones que ya no están en el buzón`);
  // una carpeta de máquina que ya no tiene NINGÚN archivo en el buzón (la borró quien mantiene: un laboratorio que
  // escribió ahí) se va entera, registros incluidos; si no, el sitio la seguiría mostrando. Con un listado vacío no se
  // borra ninguna: un buzón vacío de golpe es más probable que sea un error que una limpieza total.
  const conAlgo = new Set(listado.map((b) => formaDelNombre(b.nombre)).filter(Boolean).map((f) => f.maquina));
  if (conAlgo.size) {
    let carpetasIdas = 0;
    for (const maquina of carpetas) {
      if (conAlgo.has(maquina)) continue;
      try { fs.rmSync(path.join(dirBuzon, maquina), { recursive: true, force: true }); carpetasIdas += 1; }
      catch (e) { log(`no se pudo podar la carpeta ${maquina} (${e.code || e.message})`); }
    }
    if (carpetasIdas) log(`el espejo borró ${carpetasIdas} carpeta(s) de máquina que ya no están en el buzón`);
    n += carpetasIdas;
  }
  return n;
}

/**
 * La cuenta, el contenedor y la credencial del SITIO (`opts.cuenta`, `opts.contenedor`, `opts.credencial`: una SAS de
 * sólo lectura o la identidad administrada): `{ cfg, tk }`, o `{ falla: [codigo, estado, motivo] }`. La cuenta y el
 * contenedor arman el host adonde va la credencial: sólo la forma de Azure Storage, antes de pedir nada.
 */
async function credencialDelSitio(opts) {
  if (typeof opts.contenedor !== 'string' || !opts.contenedor) return { falla: [2, 'config_rota', 'la bajada del sitio necesita cuenta, contenedor y carpeta'] };
  if (!/^[a-z0-9]{3,24}$/.test(opts.cuenta) || !/^[a-z0-9](?:[a-z0-9-]{1,61})[a-z0-9]$/.test(opts.contenedor)) {
    return { falla: [2, 'config_rota', 'la cuenta o el contenedor del buzón no tienen la forma de Azure Storage: no se manda la credencial'] };
  }
  const cfg = { cuenta: opts.cuenta, contenedor: opts.contenedor, tenant: '' };
  const cred = opts.credencial || {};
  let tk;
  if (typeof cred.sas === 'string') {
    const negativa = negativaDeLectura(cred.sas);
    if (negativa) return { falla: [2, 'llave_con_escritura', negativa], aviso: negativa };
    tk = { token: { sas: cred.sas.replace(/^\?/, '') } };
  } else if (cred.managed === true) {
    tk = await require(path.join(__dirname, '..', 'site', 'cloud', 'azure.js')).tokenDeIdentidad('https://storage.azure.com/');
  } else return { falla: [2, 'config_rota', 'la bajada del sitio necesita una credencial: { sas } o { managed: true }'] };
  if (!tk.token) return { falla: [1, tk.estado || 'sin_permiso', tk.motivo] };
  return { cfg, tk };
}

/**
 * El contenedor de Azure como almacén de la bajada: `{ destino, listar(prefijo), leer(nombre, timeoutMs, maxBytes) }`, con el
 * listado y el GET de siempre. Un conector de buzón trae el suyo con la misma forma (integrations/<n>/, kind mailbox).
 * La respuesta de `leer` puede traer `estado` y `motivo` cuando el almacén ya la clasificó (por ejemplo, un token que
 * venció): la bajada usa ese estado tal cual, antes de mirar el código HTTP.
 */
function almacenDeAzure(base, token, cfg) {
  return {
    destino: `${cfg.cuenta}/${cfg.contenedor}`,
    listar: (prefijo = '') => listarTodo(base, token, cfg, prefijo),
    leer: (nombre, timeoutMs, maxBytes) => pedir(`${base}/${nombre.split('/').map(encodeURIComponent).join('/')}`, token, timeoutMs, maxBytes),
  };
}

/**
 * La conversación y el cambio de git de UNA corrida, para el detalle a demanda del sitio: `maquina` y `base` (el nombre
 * del volcado sin `.json`), bajados a `<dir>/<maquina>/`. De cada parte, la versión más nueva que haya en el buzón.
 * `{ codigo, res: { estado, motivo, bajados } }`; sin ninguna de las dos en el buzón, `estado: 'sin_partes'`.
 */
async function bajarUnaCorrida(opts = {}) {
  const res = { estado: null, motivo: null, bajados: 0 };
  const fin = (codigo, estado, motivo) => { res.estado = estado; res.motivo = motivo || null; return { codigo, res }; };
  if (!opts.dir || !FORMA_MAQUINA.test(String(opts.maquina || '')) || !/^[^/\\]+$/.test(String(opts.base || ''))) return fin(2, 'config_rota', 'falta la carpeta, la máquina o la ejecución');
  // `almacen` (un conector de buzón): lista y lee por él, con la credencial que ya tiene; si no, Azure con la del sitio
  let almacen = opts.almacen || null;
  if (!almacen) {
    const c = await credencialDelSitio(opts);
    if (c.falla) return fin(...c.falla);
    almacen = almacenDeAzure(`${String(opts.urlBase || urlBase(c.cfg)).replace(/\/+$/, '')}/${encodeURIComponent(c.cfg.contenedor)}`, c.tk.token, c.cfg);
  }
  const ls = await almacen.listar(`${opts.maquina}/`);
  if (ls.permiso) return fin(1, 'sin_permiso', ls.motivo);
  if (ls.estado) return fin(1, ls.estado, ls.motivo);
  let alguna = false;
  for (const parte of [`${opts.base}.hilo.jsonl.gz`, `${opts.base}.cambio.json.gz`]) {
    const todas = ls.blobs.map((b) => ({ b, f: formaDelNombre(b.nombre) })).filter(({ f }) => f && f.maquina === opts.maquina && f.archivo === parte);
    if (!todas.length) continue;
    alguna = true;
    const conTopeDelSitio = parte.endsWith('.hilo.jsonl.gz') && Number.isFinite(opts.hiloTopeBytes) && opts.hiloTopeBytes > 0;
    // como la pasada: la versión que pasa su tope de bajada no cuenta, y se usa la anterior (una versión nueva y enorme
    // subida con la llave de sólo crear no le saca el detalle a la ejecución). La conversación en el sitio no: la
    // pasada mira la más nueva contra el tope del sitio y la da por grande, y el detalle dice lo mismo
    const versiones = conTopeDelSitio ? todas : todas.filter(({ b }) => Number.isFinite(b.largo) && b.largo <= topeDeBajada(parte));
    const topeParte = conTopeDelSitio ? Math.min(opts.hiloTopeBytes, topeDeBajada(parte)) : topeDeBajada(parte);
    if (!versiones.length) return fin(1, 'grande', `${todas[0].b.nombre} pasa el tope de bajada (${mbDe(topeParte)} MB) en todas sus versiones: no se pidió`);
    // la más nueva: el nombre sin versión es la más vieja
    versiones.sort((x, y) => ((x.f.version || '') < (y.f.version || '') ? -1 : 1));
    const { b } = versiones[versiones.length - 1];
    if (!Number.isFinite(b.largo) || b.largo > topeParte) return fin(1, 'grande', `${b.nombre} pesa ${mbDe(b.largo)} MB y pasa el tope de bajada (${mbDe(topeParte)} MB): no se pidió`);
    const r = await almacen.leer(b.nombre, Math.max(60000, Math.min(300000, b.largo / 20)), b.largo);
    if (r.error) return fin(1, 'sin_red', `sin red al bajar ${b.nombre} (${r.error.code || r.error.message})`);
    if (r.estado) return fin(1, r.estado, r.motivo);
    if (r.status !== 200) return fin(1, 'servicio_fallo', `el buzón contestó ${r.status} al bajar ${b.nombre}`);
    const md5 = crypto.createHash('md5').update(r.cuerpo).digest('base64');
    if (r.cortado || r.cuerpo.length !== b.largo || (b.md5 && b.md5 !== md5)) return fin(1, 'servicio_fallo', `${b.nombre} llegó distinto (${r.cortado ? `más de los ${b.largo} bytes del listado: se cortó` : `${r.cuerpo.length} bytes`})`);
    const destino = path.join(opts.dir, opts.maquina, parte);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, r.cuerpo);
    res.bajados += 1;
  }
  return alguna ? fin(0, 'bajado') : fin(1, 'sin_partes', 'la ejecución no tiene su conversación ni su cambio en el buzón');
}

async function bajar(opts = {}) {
  const res = { bajado: false, estado: null, motivo: null, codigo: null, completo: false, blobs: 0, bajados: 0, bytes: 0, al_dia: 0, ignorados: 0, ignorados_nombres: [], omitidos: 0, versiones_viejas: 0, versiones_incompletas: 0, sin_tiempo: 0, aviso: null, resumidos: 0, por_tope: 0, podados: 0, hilos_grandes: 0, grandes: 0, grandes_nombres: [], coberturas_ilegibles: 0, registros_enteros: true, volcados_enteros: true, huellas_enteras: false };
  const log = (m) => { if (opts.log) opts.log(m); };
  // Desde que el listado se leyó, toda pasada —también la parcial— deja la unión de carpetas en el espejo, salvo la que
  // cortó antes de bajar todos los volcados, o la que no pudo bajar un archivo de una carpeta vieja: con la vieja a medio
  // bajar su huella no coincide y la unión cambiaría de una pasada a otra. Ésas dejan la anterior.
  let espejoParaUniones = null;
  let aMedias = null;   // las carpetas con un archivo que no bajó o no se pudo comparar
  // Una pasada que no terminó bien nunca dice «bajado»: lo que sí bajó queda en disco y contado en `bajados`.
  const fin = (codigo, estado, motivo) => {
    if (espejoParaUniones && !(res.registros_enteros && res.volcados_enteros)) res.uniones = 'no escritas: la pasada cortó antes de bajar todos los volcados';
    else if (espejoParaUniones) { const m = escribirCarpetasDeMaquina(espejoParaUniones, aMedias); res.uniones = m || 'escritas'; if (m) log(m); }
    if (espejoParaUniones && opts.mergesA) {
      try { res.merges = mergesDelEspejo(espejoParaUniones, opts.mergesA); }
      catch (e) { res.merges = null; log(`no se pudieron dejar los merges en ${opts.mergesA} (${e.code || e.message})`); if (codigo === 0) { codigo = 1; estado = 'error_merges'; motivo = `los merges bajados no se pudieron escribir (${e.code || e.message})`; } }
    }
    res.estado = estado; if (motivo) res.motivo = motivo; if (codigo !== 0) res.bajado = false;
    // El único criterio de «leído entero» (ver la cabecera).
    res.codigo = codigo;
    res.completo = codigo === 0 && (estado === 'bajado' || estado === 'al_dia') && res.sin_tiempo === 0;
    // cómo le fue a esta pasada, en el espejo: el aviso de «hay lugar» lo lee para saber si las corridas de las otras
    // máquinas están al día (T-501). Sólo en un espejo que ya existe: en la máquina de otro, o sin permiso, la bajada no
    // crea la carpeta (y el aviso dice que el buzón nunca se bajó). Una que no se puede escribir se dice y no cambia el
    // resultado
    if (marcaEn && fs.existsSync(marcaEn)) {
      try {
        escribirAtomico(path.join(marcaEn, '.ultima-bajada.json'), `${JSON.stringify({ at: new Date().toISOString(), codigo, estado, completo: res.completo })}\n`);
      } catch (e) { log(`no pude dejar cómo terminó la bajada (${e.code || e.message})`); }
    }
    return { codigo, res };
  };
  // la carpeta del espejo, cuando ya se sabe: las salidas de antes (opciones mal escritas) no dejan marca
  let marcaEn = null;
  const sinHilos = opts.sinHilos === true;
  // la revisión nocturna de las ejecuciones (`--threads-since`): la conversación y el cambio sólo de las ejecuciones
  // que arrancaron desde esa fecha —la del nombre—; bajar todas cada noche serían gigas
  const hilosDesde = opts.hilosDesde === undefined || opts.hilosDesde === null ? null : String(opts.hilosDesde);
  // con forma y que exista: un mes 13 tiene la forma, y comparado como texto omitiría todo en silencio
  const diaReal = (f) => { const d = new Date(`${f}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f; };
  if (hilosDesde !== null && !(/^\d{4}-\d{2}-\d{2}$/.test(hilosDesde) && diaReal(hilosDesde))) return fin(2, 'config_rota', `hilosDesde no es una fecha AAAA-MM-DD real: «${hilosDesde.slice(0, 20)}»`);
  if (opts.mergesA === '') return fin(2, 'config_rota', '--merges-to sin carpeta');
  // el sitio con las conversaciones prendidas sobre un disco chico (`resumenes`): una corrida ya resumida
  // (dashboard/runs.js → resumirEspejo) no vuelve a bajar su conversación ni su cambio, y una pasada no baja más de
  // `topeBytesHilos` de esas dos partes: el sitio resume la tanda, la borra del disco, y la pasada siguiente sigue
  const conResumenes = opts.resumenes === true && !sinHilos;
  const topeHilos = conResumenes && Number.isFinite(opts.topeBytesHilos) && opts.topeBytesHilos > 0 ? opts.topeBytesHilos : null;
  // y una conversación que sola pasa `hiloTopeBytes` no se baja nunca: la corrida queda con un resumen que dice que su
  // conversación no se leyó y por qué, con la huella de lo que hay en el buzón (no se vuelve a decidir hasta que cambie)
  const topeHilo = conResumenes && Number.isFinite(opts.hiloTopeBytes) && opts.hiloTopeBytes > 0 ? opts.hiloTopeBytes : null;

  // Con `cuenta` en las opciones, la bajada es la del sitio de la organización — la cuenta, el contenedor, la
  // credencial y la carpeta vienen de quien llama; NO se lee corridas-buzon.json, ni las integraciones de la máquina,
  // ni se usa az (la imagen del sitio no lo trae).
  // Con `almacen` (un conector de buzón, que ya tiene su credencial) también es la del sitio: lista y lee por él.
  const almacenDado = opts.almacen && typeof opts.almacen.listar === 'function' && typeof opts.almacen.leer === 'function' ? opts.almacen : null;
  const delSitio = (typeof opts.cuenta === 'string' && opts.cuenta !== '') || Boolean(almacenDado);
  // `dirBuzon` en las opciones gana sobre la variable: quien llama dice dónde escribir sin tocar el ambiente; sin
  // él, la variable o la carpeta de siempre
  const dirBuzon = path.resolve(delSitio ? opts.dir : (opts.dirBuzon || process.env.TYCON_MAILBOX_DIR || path.join(CASA_PIPELINE, 'corridas-buzon')));
  const casa = path.dirname(dirBuzon);
  const rutaIndice = path.resolve(delSitio ? path.join(casa, 'mailbox-downloads.json') : (process.env.TYCON_DOWNLOADS_LOG || path.join(casa, 'mailbox-downloads.json')));
  // la bajada del sitio no deja marca: su espejo no lo lee el aviso de la coordinadora (`dejarMarca` lo cambia)
  if (opts.dejarMarca === undefined ? !delSitio : opts.dejarMarca === true) marcaEn = dirBuzon;

  let cfg;
  let tkDelSitio = null;
  // la llave de otro proveedor: el almacén de bajada de su conector, que ya sabe su credencial (la sesión de la persona)
  let almacenDeLaMaquina = null;
  if (delSitio) {
    if (!opts.dir) return fin(2, 'config_rota', 'la bajada del sitio necesita cuenta, contenedor y carpeta');
    if (almacenDado) cfg = null;
    else {
      // 🔴 la cuenta y el contenedor arman el host adonde va la credencial: sólo la forma de Azure Storage (la misma que
      //    leerConfig exige en el camino de las máquinas). Antes de pedir nada y antes de crear la carpeta.
      const c = await credencialDelSitio(opts);
      if (c.falla) { if (c.aviso) log(c.aviso); return fin(...c.falla); }
      cfg = c.cfg;
      tkDelSitio = c.tk;
    }
  } else {
    // 0 · las integraciones: el buzón apagado → exit 0 y una línea; y bajar de Azure necesita la sesión de az,
    //     así que Azure DevOps apagada → exit 0 y una línea. Configuración rota → exit 2 con archivo, clave y motivo.
    //     Una llave de otro proveedor se mira con el buzón prendido y antes que Azure DevOps, que no le hace falta: la
    //     lee el almacén de bajada de su conector, con la sesión de la persona; sin uno, no es de esta bajada.
    for (const llave of ['mailbox', 'ado']) {
      const integ = integracionBuzon(llave);
      if (integ.error) { log(integ.error); return fin(2, 'config_rota', integ.error); }
      if (!integ.prendida) { log(integ.apagada); return fin(0, 'apagado', integ.apagada); }
      if (llave === 'mailbox' && proveedorDeLaLlave()) {
        const a = almacenDeBajadaDeLaLlave();
        if (!a.almacen) return fin(a.codigo, a.estado, a.estado === 'no_soportado' ? noSoportado(proveedorDeLaLlave()) : a.motivo);
        almacenDeLaMaquina = a.almacen;
        break;
      }
    }
    if (!almacenDeLaMaquina) {
      const lc = leerConfig(['cuenta', 'contenedor', 'tenant']);
      if (!lc.cfg) return fin(1, lc.estado, lc.motivo);
      cfg = lc.cfg;
    }
  }

  // Sin permiso para leer: exit 0, sin carpeta, una vez por día.
  const sinPermiso = (estado, motivo) => {
    res.aviso = selloDiario(path.join(casa, 'download-runs-no-permission.seal'), `${estado}: ${motivo}`);
    if (res.aviso === 'emitido') log(`no se bajan las ejecuciones del buzón: ${motivo}`);
    return fin(0, estado, motivo);
  };

  // La credencial: la sesión de az (la máquina de quien tiene el rol) o, para el sitio, la que pasa quien llama —una SAS
  // de sólo lectura, o la identidad administrada de la plataforma (scripts/site/cloud/azure.js)—.
  let almacen = almacenDado || almacenDeLaMaquina;
  if (!almacen) {
    const tk = delSitio ? tkDelSitio : tokenDeAz(cfg.tenant.trim());
    if (!tk.token) return sinPermiso(tk.estado, tk.motivo);
    almacen = almacenDeAzure(`${String(delSitio && opts.urlBase ? opts.urlBase : urlBase(cfg)).replace(/\/+$/, '')}/${encodeURIComponent(cfg.contenedor)}`, tk.token, cfg);
  }
  const inicio = Date.now();
  const tope = Number.isFinite(opts.budgetMs) ? opts.budgetMs : 120000;

  // 1 · el listado entero (paginado)
  const ls = await almacen.listar('');
  if (ls.permiso) return sinPermiso('sin_permiso', ls.motivo);
  if (ls.estado) return fin(1, ls.estado, ls.motivo);
  const listado = ls.blobs;
  res.blobs = listado.length;
  // `soloHuellas` (el sitio, con una oficina esperando su huella): baja sólo los archivos `office-keys/`. No toca nada
  // más del espejo: ni lo poda ni rehace la unión de carpetas, que son de la pasada entera
  const soloHuellas = opts.soloHuellas === true;
  if (!soloHuellas) espejoParaUniones = dirBuzon;
  // con el listado entero en la mano, el espejo borra las corridas que ya no están en el buzón (antes de bajar: el lugar
  // que libera es el que usa la pasada)
  if (opts.podar === true && !soloHuellas) res.podados = podarEspejo(dirBuzon, listado, log);

  let indice = { version: 1, destino: almacen.destino, blobs: {} };
  try {
    const i = JSON.parse(fs.readFileSync(rutaIndice, 'utf8'));
    if (i && i.destino === indice.destino && i.blobs && typeof i.blobs === 'object') indice = i;
  } catch (_) { /* sin índice: se compara por MD5, y lo que no traiga MD5 se baja una vez */ }
  // `confiarIndice` (el sitio, entre una verificación entera y la siguiente): un blob cuyo MD5 y tamaño son los que el
  // índice anotó al bajarlo no se mira en el disco. En el disco montado del sitio cada mirada es una apertura que se
  // cobra; el espejo sólo lo escribe esta bajada, así que lo anotado es lo que hay. Lo que el buzón ya no lista sale del
  // índice: si vuelve, se mira de nuevo
  const confiar = opts.confiarIndice === true;
  let indiceSucio = false;
  const listados = new Set(listado.map((b) => b.nombre));
  for (const n of Object.keys(indice.blobs)) if (!listados.has(n)) { delete indice.blobs[n]; indiceSucio = true; }
  if (!isObject(indice.resumenes)) indice.resumenes = {};

  // 2 · qué falta o cambió
  const md5Local = (ruta, st, previo) => {
    if (previo && previo.md5 && previo.size === st.size && Math.floor(previo.mtimeMs) === Math.floor(st.mtimeMs)) return previo.md5;
    return crypto.createHash('md5').update(fs.readFileSync(ruta)).digest('base64');
  };
  const pendientes = [];
  const noLeidos = [];
  // Lo que se volvió a subir lleva versión. ANTES de comparar con el disco se elige, por clave, qué blob es
  // «el de ahora»: de una corrida, la versión más nueva (el nombre sin versión es la más vieja); de los registros de una
  // máquina, el juego más nuevo que está COMPLETO. El espejo queda con la ruta sin versión: los lectores no cambian.
  const porClave = new Map();
  const juegos = new Map();
  const instintosOmitidos = new Set();
  // los registros que pasan su tope, por juego (`<maquina>\0<versión>` → sus archivos): no se bajan (A45)
  const juegosConGrandes = new Map();
  const nombrarGrande = (texto) => { if (res.grandes_nombres.length < 20) res.grandes_nombres.push(texto); };
  // lo que se hace con un JUEGO por eso va primero y con su propio tope: con más de 20 archivos grandes no se callaría
  const avisosDeJuego = [];
  const avisarJuego = (texto) => { if (avisosDeJuego.length < 20) avisosDeJuego.push(texto); };
  // Una conversación que esta pasada no baja y quedó de una anterior es una copia: se borra a la semana de bajada, y sólo si
  // tiene la huella que el buzón acaba de listar. En el disco del sitio no: ahí cada mirada se cobra, y ya guarda resúmenes.
  const soltadas = { n: 0, bytes: 0, fallas: 0 };
  const omitir = (b, forma) => {
    res.omitidos += 1;
    if (!delSitio && b.md5) soltarCopia(path.join(dirBuzon, forma.maquina, forma.archivo), 7, 'md5', 'base64', b.md5, soltadas);
  };
  for (const b of listado) {
    const forma = formaDelNombre(b.nombre);
    // un blob que el almacén marca `codificado` llega transformado y nunca casa con el listado: contarlo como no bajado
    // dejaría cada pasada en «parcial» y el sitio sin armar, por un solo objeto que la subida del arnés no escribe
    if (!forma || !Number.isFinite(b.largo) || b.codificado === true) { res.ignorados += 1; if (res.ignorados_nombres.length < 20) res.ignorados_nombres.push(nombreMostrable(b.nombre)); continue; }
    // Lo que pasa su tope de bajada no se pide (no se podría abrir). La conversación en el sitio la ve antes su propio
    // tope, más chico (`hiloTopeBytes`), que además le escribe el resumen «sin conversación».
    const esHilo = /\.hilo\.jsonl\.gz$/.test(forma.archivo);
    // Va a su propia lista, no a la de los nombres sin forma: el sitio lo muestra a quien mantiene (A45).
    if (b.largo > topeDeBajada(forma.archivo) && !(esHilo && topeHilo)) {
      res.grandes += 1;
      nombrarGrande(`${nombreMostrable(b.nombre)} (pesa ${mbDe(b.largo)} MB: pasa el tope de bajada de ${mbDe(topeDeBajada(forma.archivo))} MB)`);
      if (forma.archivo.startsWith('registros/')) {
        const k = `${forma.maquina}\0${forma.version || ''}`;
        if (!juegosConGrandes.has(k)) juegosConGrandes.set(k, new Set());
        juegosConGrandes.get(k).add(forma.archivo);
      }
      continue;
    }
    if (soloHuellas && tipoDelBlob(forma) !== 'huella') { res.omitidos += 1; continue; }
    // El hilo y el cambio de git traen código de todos los repos: sin pedirlos no bajan. De TODAS sus versiones.
    if (sinHilos && /\.(hilo\.jsonl|cambio\.json)\.gz$/.test(forma.archivo)) { omitir(b, forma); continue; }
    // Con `hilosDesde`, una conversación o un cambio de una ejecución anterior a esa fecha no se baja. Un nombre sin
    // fecha legible se baja: no se sabe de cuándo es.
    // Las dos formas de nombre que sube upload-runs.js: `<story>-<AAAA-MM-DD>T<hhmm>` y, la de una sin cerrar,
    // `<story>-<AAAAMMDDhhmmss>-sin-cerrar`.
    if (hilosDesde) {
      const f = /-(\d{4}-\d{2}-\d{2})T\d{4}\.(hilo\.jsonl|cambio\.json)\.gz$/.exec(forma.archivo);
      const s = f ? null : /-(\d{4})(\d{2})(\d{2})\d{6}-sin-cerrar\.(hilo\.jsonl|cambio\.json)\.gz$/.exec(forma.archivo);
      const dia = f ? f[1] : s ? `${s[1]}-${s[2]}-${s[3]}` : null;
      if (dia && dia < hilosDesde) { omitir(b, forma); continue; }
    }
    // los días de instintos traen comandos: se bajan sólo con `--instincts` (el que propone); sin la opción se
    // cuentan una vez por carpeta y día, no por versión
    if (forma.archivo.startsWith('instincts/') && opts.instintos !== true) { instintosOmitidos.add(`${forma.maquina}/${forma.archivo}`); continue; }
    // los días de horas y tokens los baja quien los muestra (`--workdays`, el sitio); sin la opción, como los instintos
    if (forma.archivo.startsWith('jornadas/') && opts.jornadas !== true) { instintosOmitidos.add(`${forma.maquina}/${forma.archivo}`); continue; }
    // los archivos de los merges los baja sólo quien los junta (`--merges-to`, el nocturno del tablero)
    if (forma.archivo.startsWith('merges/') && !opts.mergesA) { res.ignorados += 1; if (res.ignorados_nombres.length < 20) res.ignorados_nombres.push(nombreMostrable(b.nombre)); continue; }
    if (forma.archivo.startsWith('registros/')) {
      if (!juegos.has(forma.maquina)) juegos.set(forma.maquina, new Map());
      const vs = juegos.get(forma.maquina);
      const v = forma.version || '';
      if (!vs.has(v)) vs.set(v, new Map());
      vs.get(v).set(forma.archivo, { b, forma });
    } else {
      const k = `${forma.maquina}/${forma.archivo}`;
      if (!porClave.has(k)) porClave.set(k, []);
      porClave.get(k).push({ b, forma });
    }
  }
  res.omitidos += instintosOmitidos.size;
  decirSoltadas(soltadas, 'bajados hace más de 7 días: el buzón los tiene iguales', log);
  const elegidos = [];
  for (const lista of porClave.values()) {
    lista.sort((x, y) => ((x.forma.version || '') < (y.forma.version || '') ? -1 : 1));
    elegidos.push(lista[lista.length - 1]);
    res.versiones_viejas += lista.length - 1;
  }
  // la cobertura que se leyó para decidir si un juego está completo no se vuelve a pedir al bajarlo
  const coberturasLeidas = new Map();
  const juegoCompleto = async (maquina, juego) => {
    const cob = juego.get('registros/cobertura.json');
    if (!cob) return { completo: false };
    let texto = null;
    try {
      const local = path.join(dirBuzon, maquina, 'registros', 'cobertura.json');
      const cuerpo = fs.readFileSync(local);
      if (cob.b.md5 && crypto.createHash('md5').update(cuerpo).digest('base64') === cob.b.md5) texto = cuerpo;
    } catch (_) { /* no está en el espejo: se pide */ }
    if (texto === null) {
      const r = await almacen.leer(cob.b.nombre, 60000, cob.b.largo);
      if (r.error) return { estado: 'sin_red', motivo: `sin red a mitad de la bajada (${r.error.code || r.error.message}) al leer ${cob.b.nombre}` };
      if (r.estado) return { estado: r.estado, motivo: r.motivo };
      if (r.status === 401 || r.status === 403) return { estado: 'sin_permiso_a_mitad', motivo: `el buzón dejó listar pero no leer ${cob.b.nombre} (${r.status})` };
      // 🔴 Un error del servicio NO es «el juego está incompleto»: tomar en silencio la versión anterior dejaría el espejo
      //    con datos viejos y la pasada diciendo «leída entera».
      if (r.status !== 200) return { estado: 'servicio_fallo', motivo: `el buzón contestó ${r.status} al leer ${cob.b.nombre}: no se pudo saber si ese juego de registros está completo` };
      texto = r.cuerpo;
      coberturasLeidas.set(cob.b.nombre, r);
    }
    // Una cobertura que no se puede leer tampoco es «incompleto»: se dice (la pasada sale parcial) y se sigue con la
    // versión anterior, que queda en el espejo como hoy.
    let c;
    try { c = JSON.parse(texto.toString('utf8')); } catch (_) { c = null; }
    // 🔴 No va a «no leídos» (A59, 27/11): eso dejaba la pasada «parcial» en cada vuelta mientras la cobertura rota
    //    estuviera, y con la llave de sólo crear cualquiera la subía. Quien llama la nombra y sigue con el juego anterior
    if (!c || !c.fuentes || typeof c.fuentes !== 'object') return { completo: false, ilegible: true };
    const faltan = [];
    for (const [id, f] of Object.entries(c.fuentes)) {
      if (!f || f.estado !== 'medido') continue;
      const reg = REGISTROS.find((x) => x.replace(/\.[^.]+$/, '') === id);
      if (reg && !juego.has(`registros/${reg}.gz`)) faltan.push(`registros/${reg}.gz`);   // una fuente que este arnés no conoce no se exige
    }
    return { completo: faltan.length === 0, faltan };
  };
  // Un registro que pasa su tope saca a su juego sólo si la cobertura lo declara medido: si no lo declara, el juego está
  // completo sin él y baja (el registro, no). El veredicto se anota por la huella de la cobertura, para no pedirla en cada
  // pasada mientras no cambie. Con el juego de nombres de siempre, lo que se saca es su cobertura (A45).
  if (!isObject(indice.coberturas_con_grande)) indice.coberturas_con_grande = {};   // vacía no se escribe: no cambia nada
  for (const n of Object.keys(indice.coberturas_con_grande)) if (!listados.has(n)) { delete indice.coberturas_con_grande[n]; indiceSucio = true; }
  const juegoConGrande = async (maquina, v, juego) => {
    const grandes = juegosConGrandes.get(`${maquina}\0${v}`);
    const cob = juego.get('registros/cobertura.json');
    // la anotación es `{ md5, registros }`: vale para esa misma cobertura y mientras alguno de SUS registros siga enorme
    // (otro enorme que la cobertura no declara no saca al juego). Una anotación vieja (sólo la huella) no vale: se relee
    const nota = cob ? indice.coberturas_con_grande[cob.b.nombre] : null;
    const notados = isObject(nota) && Array.isArray(nota.registros) && grandes ? nota.registros.filter((x) => grandes.has(x)) : [];
    const anotado = Boolean(cob && cob.b.md5 && isObject(nota) && nota.md5 === cob.b.md5 && notados.length);
    const r = anotado ? { completo: false, faltan: notados } : await juegoCompleto(maquina, juego);
    const porGrande = grandes && !r.estado && !r.completo && Array.isArray(r.faltan) ? r.faltan.filter((f) => grandes.has(f)) : [];
    const porTamano = porGrande.length > 0;
    if (porTamano && !anotado && cob && cob.b.md5) { indice.coberturas_con_grande[cob.b.nombre] = { md5: cob.b.md5, registros: porGrande }; indiceSucio = true; }
    return { ...r, porTamano };
  };
  for (const [maquina, vs] of juegos) {
    // los juegos versionados, del más nuevo al más viejo; el de nombres de siempre es el más viejo de todos
    const versiones = [...vs.keys()].filter(Boolean).sort().reverse();
    let elegido = null;
    for (const v of versiones) {
      const r = await juegoConGrande(maquina, v, vs.get(v));
      // cortó antes de bajar los volcados: no deja la unión de carpetas (la misma regla que la pasada sin tiempo)
      if (r.estado) { res.registros_enteros = false; return fin(1, r.estado, `${r.motivo}${res.bajados ? ` — ${res.bajados} sí bajaron` : ''}`); }
      if (r.completo) { elegido = v; break; }
      // un juego cuya cobertura declara medido un registro que pasa su tope nunca va a bajar entero: no es «incompleto»
      // (eso es una subida a medias), se nombra y se usa el anterior
      if (r.porTamano) { avisarJuego(`${nombreMostrable(`${maquina}/registros/${v}`)} (su cobertura declara un registro que pasa su tope: se usa el juego anterior)`); continue; }
      // una cobertura rota tampoco va a cambiar: no es «incompleta» ni deja la pasada parcial; se nombra (A59)
      if (r.ilegible) { res.coberturas_ilegibles += 1; avisarJuego(`${nombreMostrable(`${maquina}/registros/${v}`)} (su cobertura no se puede leer: se usa el juego anterior)`); continue; }
      res.versiones_incompletas += 1;
    }
    if (elegido === null && vs.has('')) elegido = '';
    if (elegido === null) continue;
    for (const v of vs.keys()) if (v !== elegido && (v === '' || v < elegido)) res.versiones_viejas += 1;
    // el juego de nombres de siempre no se elige por su cobertura: si ésta declara medido un registro que pasa su tope,
    // bajarla lo daría por medido sin estar en el espejo. Queda la anterior (o ninguna), y se dice
    let sinCobertura = null;
    if (elegido === '' && juegosConGrandes.has(`${maquina}\0`)) {
      const r = await juegoConGrande(maquina, '', vs.get(''));
      if (r.estado) { res.registros_enteros = false; return fin(1, r.estado, `${r.motivo}${res.bajados ? ` — ${res.bajados} sí bajaron` : ''}`); }
      if (r.ilegible) { res.coberturas_ilegibles += 1; sinCobertura = 'no se puede leer'; } else if (r.porTamano) sinCobertura = 'declara un registro que pasa su tope';
    }
    if (sinCobertura) avisarJuego(`${nombreMostrable(`${maquina}/registros/cobertura.json`)} (no se baja: ${sinCobertura}; queda la anterior)`);
    elegidos.push(...[...vs.get(elegido).values()].filter((e) => !(sinCobertura && e.forma.archivo === 'registros/cobertura.json')));
  }
  // con resúmenes: las dos partes de cada corrida (conversación y cambio) se deciden JUNTAS. Una corrida está resumida si
  // su resumen tiene la huella de cada parte que hay en el buzón; si una cambió, se bajan las dos (el resumen se rehace
  // con las dos, y rehacerlo con una sola perdería lo que traía la otra)
  const partesDe = new Map();
  if (conResumenes) {
    for (const e of elegidos) {
      const m = PARTE_DE_CORRIDA.exec(e.forma.archivo);
      if (!m) continue;
      const k = `${e.forma.maquina}/${m[1]}`;
      if (!partesDe.has(k)) partesDe.set(k, []);
      partesDe.get(k).push(e);
    }
  }
  const resumidas = new Map();
  // las huellas de cada resumen (`hilo_md5`, `cambio_md5`) quedan en el índice: con `confiarIndice` no se vuelve a abrir
  // el resumen para leerlas. Las de corridas que el buzón ya no trae salen; la bajada sólo de huellas no mira las corridas
  // y no las toca
  if (!soloHuellas) for (const k of Object.keys(indice.resumenes)) if (!partesDe.has(k)) { delete indice.resumenes[k]; indiceSucio = true; }
  const huellasDelResumen = (k) => {
    const anotadas = indice.resumenes[k];
    if (confiar && isObject(anotadas)) return anotadas;
    const doc = leerResumenDe(path.join(dirBuzon, ...k.split('/')) + '.json');
    const h = doc ? { hilo_md5: doc.hilo_md5 || null, cambio_md5: doc.cambio_md5 || null } : null;
    if (h && (!isObject(anotadas) || anotadas.hilo_md5 !== h.hilo_md5 || anotadas.cambio_md5 !== h.cambio_md5)) { indice.resumenes[k] = h; indiceSucio = true; }
    if (!h && anotadas) { delete indice.resumenes[k]; indiceSucio = true; }
    return h;
  };
  const estaResumida = (k) => {
    if (!resumidas.has(k)) {
      const doc = huellasDelResumen(k);
      resumidas.set(k, Boolean(doc) && partesDe.get(k).every(({ b, forma }) => (b.md5
        ? doc[/\.hilo\.jsonl\.gz$/.test(forma.archivo) ? 'hilo_md5' : 'cambio_md5'] === b.md5
        : Boolean(b.etag && indice.blobs[b.nombre] && indice.blobs[b.nombre].etag === b.etag))));
    }
    return resumidas.get(k);
  };
  const grandes = new Map();
  const grandeSinBajar = (k) => {
    if (!grandes.has(k)) {
      const partes = partesDe.get(k);
      const hilo = partes.find(({ forma }) => /\.hilo\.jsonl\.gz$/.test(forma.archivo));
      const es = Boolean(hilo && hilo.b.largo > topeHilo);
      if (es) {
        const cambio = partes.find(({ forma }) => /\.cambio\.json\.gz$/.test(forma.archivo));
        const mb = (n) => Math.round(n / (1024 * 1024));
        const doc = { v: 1, hilo_md5: hilo.b.md5 || null, cambio_md5: cambio ? cambio.b.md5 || null : null, cambios: {
          estado: 'sin_hilo',
          motivo: `la conversación pesa ${mb(hilo.b.largo)} MB y pasa el tope del sitio (${mb(topeHilo)} MB): no se bajó ni se leyó, y esta ejecución queda sin su descripción ni sus cambios`,
        } };
        try {
          const destino = require('../nightly/dashboard/changes.js').rutaDeResumen(path.join(dirBuzon, ...k.split('/')) + '.json');
          fs.mkdirSync(path.dirname(destino), { recursive: true });
          const tmp = `${destino}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
          fs.writeFileSync(tmp, require('zlib').gzipSync(JSON.stringify(doc)));
          fs.renameSync(tmp, destino);
          res.hilos_grandes += 1;
        } catch (e) { noLeidos.push(`${hilo.b.nombre} (pasa el tope y su resumen no se pudo escribir: ${e.code || e.message})`); }
      }
      grandes.set(k, es);
    }
    return grandes.get(k);
  };
  for (const { b, forma } of elegidos) {
    const local = path.join(dirBuzon, forma.maquina, forma.archivo);
    const parte = conResumenes ? PARTE_DE_CORRIDA.exec(forma.archivo) : null;
    const base = parte ? `${forma.maquina}/${parte[1]}` : null;
    if (base && estaResumida(base)) { res.resumidos += 1; continue; }
    if (base && topeHilo && grandeSinBajar(base)) continue;
    const previo = indice.blobs[b.nombre];
    if (confiar && previo && b.md5 && previo.md5 === b.md5 && previo.size === b.largo) { res.al_dia += 1; continue; }
    let st = null;
    try { st = fs.statSync(local); } catch (e) { if (e.code !== 'ENOENT') { noLeidos.push(`${b.nombre} (${e.code})`); continue; } }
    if (st && st.size === b.largo) {
      let igual;
      try { igual = b.md5 ? md5Local(local, st, previo) === b.md5 : Boolean(previo && previo.etag && previo.etag === b.etag); }
      catch (e) { noLeidos.push(`${b.nombre} (${e.code || e.message})`); continue; }
      // lo que ya está en el disco y coincide se anota (con su MD5) si el índice no lo tenía: si no, el disco se vuelve a
      // leer entero en cada pasada, también con `confiarIndice`
      if (igual) {
        res.al_dia += 1;
        if (b.md5 && !(previo && previo.md5 === b.md5 && previo.size === st.size)) { indice.blobs[b.nombre] = { etag: b.etag, size: st.size, md5: b.md5, mtimeMs: st.mtimeMs }; indiceSucio = true; }
        continue;
      }
    }
    pendientes.push({ ...b, ...forma, local, ...(base ? { base } : {}) });
  }

  // 🔴 Las HUELLAS de las oficinas primero (A299): son unos cientos de bytes, y una máquina que pidió el alta espera que
  //    el sitio las lea para que aparezca Aprobar. Detrás de las corridas, con el sitio poniéndose al día, esperaban a que
  //    el buzón bajara entero. Después los REGISTROS: los .gz de cada máquina, su cobertura, y recién ahí las corridas.
  //    Con el orden del listado (bypass, cobertura, gates) un corte dejaría la cobertura nueva junto a un gates viejo,
  //    y los registros esperarían detrás de todas las corridas de la máquina.
  const rango = (p) => (p.archivo.startsWith('office-keys/') ? 0 : p.archivo.startsWith('registros/') ? (p.archivo === 'registros/cobertura.json' ? 2 : 1) : 3);
  pendientes.sort((a, b) => rango(a) - rango(b) || (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0));

  // Lo que no se baja se NOMBRA: la llave de escritura está en el repo, así que cualquiera puede dejar un
  // nombre sin forma de corrida, y la vista nunca lo va a ver (no llega al disco).
  if (avisosDeJuego.length) res.grandes_nombres = [...avisosDeJuego, ...res.grandes_nombres].slice(0, 40);
  if (res.grandes || res.coberturas_ilegibles) log(`${res.grandes} archivo(s) del buzón pasan su tope de bajada y ${res.coberturas_ilegibles} cobertura(s) no se pueden leer; no se bajan: ${res.grandes_nombres.join(', ')}${res.grandes_nombres.length - avisosDeJuego.length < res.grandes ? '…' : ''}`);
  if (res.ignorados) log(`${res.ignorados} blob(s) del buzón no tienen forma <maquina>/<volcado, hilo o cambio> y no se bajaron: ${res.ignorados_nombres.join(', ')}${res.ignorados > res.ignorados_nombres.length ? '…' : ''}`);

  // 3 · bajar, archivo por archivo, dentro del presupuesto
  // El índice se guarda una vez al final de la pasada (también si corta), y en una pasada larga como mucho cada
  // `intervaloIndiceMs` (10 s si no se dice), nunca después de cada archivo: con el disco del sitio sobre un
  // almacenamiento de objetos (Cloud Run con un volumen de Cloud Storage), cada reescritura es una mutación del mismo
  // objeto, que admite una por segundo, y con varios trabajadores en paralelo daba 429. Si el proceso muere antes de
  // guardar, la pasada siguiente compara contra el disco: vuelve a mirar, no pierde nada.
  const guardarIndice = () => escribirAtomico(rutaIndice, JSON.stringify(indice, null, 1) + '\n');
  const intervaloIndice = Number.isFinite(opts.intervaloIndiceMs) && opts.intervaloIndiceMs >= 0 ? opts.intervaloIndiceMs : 10000;
  let indiceSinGuardar = indiceSucio;
  let indiceGuardadoEn = Date.now();
  const guardarIndiceSiToca = (alFinal) => {
    if (!indiceSinGuardar || (!alFinal && Date.now() - indiceGuardadoEn < intervaloIndice)) return;
    try { guardarIndice(); indiceSinGuardar = false; } catch (_) { /* el índice sólo ahorra: la próxima pasada mira el disco */ }
    indiceGuardadoEn = Date.now();
  };
  // lo que cambió antes de bajar (blobs que el buzón ya no lista, resúmenes, lo que ya estaba en el disco) se guarda
  // enseguida: con `confiarIndice`, un índice que todavía anota un blob podado lo daría por bajado si vuelve
  guardarIndiceSiToca(true);
  // y el guardado intermedio no espera a que termine un archivo: con uno grande colgado, lo ya bajado queda anotado igual
  const relojIndice = setInterval(() => guardarIndiceSiToca(false), Math.max(intervaloIndice, 1000));
  if (relojIndice.unref) relojIndice.unref();
  const malos = [];
  // La cobertura de una máquina se escribe sólo si ninguno de SUS registros falló en esta pasada.
  // 🔴 `.jsonl.gz` también: sin eso, una falla de hallazgos.jsonl.gz no retendría la cobertura.
  // 🔴 Y por NOMBRE, sacado de REGISTROS de la subida: la expresión escrita a mano no vería el guion de
  //    `legacy-names.jsonl.gz`. Una sola lista: un registro nuevo entra solo, como en la subida.
  // El nombre puede traer la versión (`<maq>/registros/v…/<registro>`): se mira el ÚLTIMO tramo.
  const tramos = (x) => x.replace(/ \(.*$/, '').split('/');
  const esFallaDeRegistro = (x) => REGISTROS.some((r) => tramos(x)[1] === 'registros' && tramos(x)[tramos(x).length - 1] === `${r}.gz`);
  const maquinasConRegistroFallido = new Set(noLeidos.filter(esFallaDeRegistro).map((x) => x.split('/')[0]));
  const falloRegistro = (p) => { if (p.archivo.startsWith('registros/') && p.archivo !== 'registros/cobertura.json') maquinasConRegistroFallido.add(p.maquina); };
  // Un archivo: lo baja, lo compara y lo escribe. Una falla que corta la pasada entera (sin red, sin permiso a mitad)
  // queda en `fatal` y los demás trabajadores no toman uno más.
  let fatal = null;
  async function bajarUno(p) {
    if (p.archivo === 'registros/cobertura.json' && maquinasConRegistroFallido.has(p.maquina)) {
      malos.push(`${p.nombre} (retenida: un registro de esa máquina no bajó)`);
      return;
    }
    // El blob se pide por su nombre en el buzón (con su versión, si la tiene); se escribe en la ruta sin versión
    const r = coberturasLeidas.get(p.nombre) || await almacen.leer(p.nombre, Math.max(60000, Math.min(300000, p.largo / 20)), p.largo);
    if (fatal) return;
    if (r.error) { fatal = [1, 'sin_red', `sin red a mitad de la bajada (${r.error.code || r.error.message}) en ${p.nombre}${res.bajados ? ` — ${res.bajados} sí bajaron` : ''}`]; return; }
    if (r.estado) { fatal = [1, r.estado, `${r.motivo}${res.bajados ? ` — ${res.bajados} sí bajaron` : ''}`]; return; }
    if (r.status === 401 || r.status === 403) { fatal = [1, 'sin_permiso_a_mitad', `el buzón dejó listar pero no leer ${p.nombre} (${r.status})${res.bajados ? ` — ${res.bajados} sí bajaron` : ''}`]; return; }
    if (r.status !== 200) { malos.push(`${p.nombre} (${r.status})`); falloRegistro(p); return; }
    const md5 = crypto.createHash('md5').update(r.cuerpo).digest('base64');
    const esperado = p.md5 || r.cabeceras['content-md5'] || null;
    if (r.cortado || r.cuerpo.length !== p.largo || (esperado && esperado !== md5)) { malos.push(`${p.nombre} (llegó distinto: ${r.cortado ? `más de los ${p.largo} bytes del listado, se cortó` : `${r.cuerpo.length} bytes`})`); falloRegistro(p); return; }
    const tmp = `${p.local}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    let st;
    try {
      fs.mkdirSync(path.dirname(p.local), { recursive: true });
      fs.writeFileSync(tmp, r.cuerpo);
      fs.renameSync(tmp, p.local);
      st = fs.statSync(p.local);   // dentro del try: si falla, se cuenta como no bajado en vez de tumbar la pasada
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch (_) { /* nada */ }
      malos.push(`${p.nombre} (no se pudo escribir: ${e.code || e.message})`);
      falloRegistro(p);
      return;
    }
    indice.blobs[p.nombre] = { etag: p.etag, size: st.size, md5, mtimeMs: st.mtimeMs };
    indiceSinGuardar = true;
    guardarIndiceSiToca(false);
    res.bajados += 1;
    res.bytes += r.cuerpo.length;
    res.bajado = true;
  }
  // 🔴 EN PARALELO, con tope: de a uno, la primera pasada de un espejo vacío no entraría en los 120 s del
  // sitio (unos 5 archivos por segundo). El orden se respeta POR FASES: todos los registros, después las
  // coberturas (que miran si un registro de su máquina falló) y recién ahí las corridas. Dentro de una fase, hasta
  // `concurrencia` a la vez (8 si no se dice). El corte por tiempo se mira antes de tomar cada archivo.
  const conc = Number.isInteger(opts.concurrencia) && opts.concurrencia >= 1 ? Math.min(opts.concurrencia, 32) : 8;
  // y, entre los `conc`, no más de `topeEnVuelo` bytes pedidos a la vez: el trabajador que no entra espera a que otro suelte
  const topeEnVuelo = Number.isFinite(opts.topeEnVueloBytes) && opts.topeEnVueloBytes > 0 ? opts.topeEnVueloBytes : TOPE_EN_VUELO;
  let enVuelo = 0;
  let esperan = [];
  const tomarLugar = async (n) => {
    while (enVuelo > 0 && enVuelo + n > topeEnVuelo) await new Promise((r) => esperan.push(r));
    enVuelo += n;
  };
  const soltarLugar = (n) => { enVuelo -= n; const w = esperan; esperan = []; for (const r of w) r(); };
  let tomados = 0;
  let corto = false;
  // el tope de conversaciones por pasada, POR CORRIDA (sus dos partes entran o quedan juntas). La primera entra siempre,
  // aunque sola pase el tope: si no, una conversación más grande que el tope no se bajaría nunca
  const bytesDeBase = new Map();
  for (const p of pendientes) if (p.base) bytesDeBase.set(p.base, (bytesDeBase.get(p.base) || 0) + p.largo);
  const decididas = new Map();
  let bytesTomados = 0;
  const entra = (p) => {
    if (!topeHilos || !p.base) return true;
    if (!decididas.has(p.base)) {
      const t = bytesDeBase.get(p.base);
      const si = bytesTomados === 0 || bytesTomados + t <= topeHilos;
      if (si) bytesTomados += t;
      decididas.set(p.base, si);
    }
    return decididas.get(p.base);
  };
  for (const fase of [0, 1, 2, 3]) {
    const cola = pendientes.filter((p) => rango(p) === fase);
    let k = 0;
    const trabajador = async () => {
      while (k < cola.length && !fatal && !corto) {
        if (Date.now() - inicio > tope) { corto = true; return; }
        const p = cola[k++]; tomados += 1;
        if (!entra(p)) { res.por_tope += 1; continue; }
        await tomarLugar(p.largo);
        // la espera pudo ser larga: si mientras tanto la pasada falló o se acabó el tiempo, éste no se pide y queda
        // como pendiente (sin esto, cada uno esperaba después su corte por inactividad)
        if (fatal || corto || Date.now() - inicio > tope) {
          soltarLugar(p.largo);
          if (!fatal) { corto = true; tomados -= 1; }
          return;
        }
        try { await bajarUno(p); } finally { soltarLugar(p.largo); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(conc, cola.length) }, trabajador));
    // un corte en cualquier fase deja volcados sin bajar; en las de registros, además, registros
    if (fatal) { clearInterval(relojIndice); guardarIndiceSiToca(true); res.volcados_enteros = false; if (fase < 3) res.registros_enteros = false; return fin(...fatal); }
    if (corto) { res.sin_tiempo = pendientes.length - tomados; res.volcados_enteros = false; if (fase < 3) res.registros_enteros = false; break; }
    // `huellas_enteras`: todas las huellas del listado están en el espejo (bajadas o ya al día). El sitio las relee con
    // eso aunque la pasada siga a medias; una que no bajó lo apaga abajo
    if (fase === 0) res.huellas_enteras = true;
  }
  clearInterval(relojIndice);
  guardarIndiceSiToca(true);
  // lo que quedó por el tope es trabajo pendiente, como lo que quedó sin tiempo: la pasada no está entera, y la
  // siguiente sigue (sources.js → buzon.seguir)
  res.sin_tiempo += res.por_tope;

  if (noLeidos.length || malos.length) {
    if ([...noLeidos, ...malos].some((x) => x.split('/')[1] === 'office-keys')) res.huellas_enteras = false;
    // un archivo que no bajó puede ser un volcado: la huella de su carpeta no se puede confiar
    aMedias = new Set([...noLeidos, ...malos].map((x) => x.split('/')[0]));
    if (noLeidos.length) res.no_leidos = noLeidos;
    if (malos.length) res.no_bajados = malos;
    return fin(1, 'parcial', `${[...noLeidos, ...malos].length} archivo(s) no se pudieron bajar o comparar: ${[...noLeidos, ...malos].slice(0, 3).join(', ')}${res.bajados ? ` — ${res.bajados} sí bajaron` : ''}`);
  }
  const omitidos = res.omitidos ? ` · ${res.omitidos} conversación(es) omitida(s) (se piden con --threads-since <fecha>)` : '';
  // El corte es a propósito (el tope de tiempo de la pasada, el de conversaciones del sitio): lo bajado queda en el espejo
  // y la pasada siguiente sigue desde ahí. Se dice con su motivo, y la línea de comandos no sale 0 (codigoDeSalida)
  if (res.sin_tiempo > 0) {
    const porTiempo = res.sin_tiempo - res.por_tope;
    const causas = [porTiempo > 0 ? `cortó en su tope de tiempo (${tope >= 1000 ? `${Math.round(tope / 1000)} s` : `${tope} ms`})` : null, res.por_tope ? `dejó ${res.por_tope} por el tope de conversaciones` : null].filter(Boolean).join(' y ');
    res.motivo = `la pasada ${causas}: quedan ${res.sin_tiempo} archivo(s) pendiente(s); lo bajado queda y la pasada siguiente sigue desde ahí. Corréla de nuevo (o con --budget-ms más grande) hasta que diga completo: true`;
  }
  log(res.bajados
    ? `bajado: ${res.bajados} archivo(s), ${res.bytes} bytes, a ${dirBuzon}${res.sin_tiempo ? ` · ${res.sin_tiempo} quedaron sin tiempo` : ''}${omitidos}`
    : `el buzón está al día en esta máquina (${res.al_dia} archivo(s))${res.sin_tiempo ? ` · ${res.sin_tiempo} quedaron sin tiempo` : ''}${omitidos}`);
  return fin(0, res.bajados ? 'bajado' : (res.sin_tiempo ? 'sin_tiempo' : 'al_dia'));
}

/**
 * El código de salida de la línea de comandos: el de la pasada, salvo la que cortó por su tope con archivos pendientes,
 * que sale SALIDA_A_MEDIAS (3) aunque `bajar()` devuelva 0. `bajar()` devuelve 0 en ese caso porque el sitio
 * (scripts/site/sources.js → buzon.seguir) lo lee así para encadenar la pasada siguiente.
 */
const SALIDA_A_MEDIAS = 3;
function codigoDeSalida(codigo, res) {
  return codigo === 0 && res && res.completo !== true && Number(res.sin_tiempo) > 0 ? SALIDA_A_MEDIAS : codigo;
}

module.exports = { codigoDeSalida, SALIDA_A_MEDIAS, filaBmad7, informeBmad7, bajar, bajarUnaCorrida, informeDeReescrituras, informeNodePropio, leerListado, formaDelNombre, tipoDelBlob, TIPOS_DE_BLOB, nombreMostrable, compararVersiones, VERSION_SOLO_CREAR, negativaDeLectura, carpetasDeMaquina, leerResumenDe, pedir, topeDeBajada, TOPE_EN_VUELO };

if (require.main === module) {
  const args = process.argv.slice(2);
  const valor = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const json = args.includes('--json');
  const budget = valor('--budget-ms');
  const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
  const accion = args.includes('--bmad7-report') ? informeBmad7 : args.includes('--harness-node-report') ? informeNodePropio : args.includes('--overwrites-report') ? informeDeReescrituras : bajar;
  accion({
    budgetMs: budget !== undefined ? Number(budget) : undefined,
    sinHilos: args.includes('--no-threads') || !args.includes('--threads-since'),   // las conversaciones se piden: pesan gigas
    // sin valor llega vacío, y con otra opción detrás llega esa opción: `bajar()` rechaza las dos (no son una fecha),
    // así nunca se apaga el filtro en silencio
    hilosDesde: args.includes('--threads-since') ? (valor('--threads-since') || '') : undefined,
    instintos: args.includes('--instincts'),
    jornadas: args.includes('--workdays'),
    soloHuellas: args.includes('--only-office-keys'),
    // como `--threads-since`: sin valor, o con otra opción detrás, llega vacío y `bajar()` lo rechaza (si no, los
    // merges irían a `ignorados` con la bajada completa, sin que nadie se entere)
    mergesA: args.includes('--merges-to') ? (valor('--merges-to') && !valor('--merges-to').startsWith('--') ? path.resolve(valor('--merges-to')) : '') : undefined,
    log: (m) => (json ? console.error : console.log)(`[${stamp()}] ${m}`),
  }).then(({ codigo: deLaPasada, res }) => {
    // `codigo` del resultado es el de salida: una pasada a medias sale 3, no 0
    const codigo = accion === bajar ? codigoDeSalida(deLaPasada, res) : deLaPasada;
    if (accion === bajar && res) res.codigo = codigo;
    if (res.motivo && codigo !== 0) console.error(`[${stamp()}] ${codigo === SALIDA_A_MEDIAS ? 'a medias' : res.estado}: ${res.motivo}`);
    if (json) console.log(JSON.stringify(res, null, 2));
    process.exitCode = codigo;
  }, (e) => {
    console.error(`[${stamp()}] error inesperado: ${e && e.stack ? e.stack : e}`);
    process.exitCode = 1;
  });
}
