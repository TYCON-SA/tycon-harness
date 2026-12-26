#!/usr/bin/env node
/**
 * production-notice.js — al abrir la sesión: regenera el índice de servidores y, SÓLO en las
 * máquinas autorizadas a tocar producción, grita si el freno no está, quedó viejo o fue alterado.
 *
 * POR QUÉ SÓLO EN ESAS MÁQUINAS: el resto del equipo no instala nada, así que un
 * aviso ahí sería ruido en cada arranque — y un aviso que suena sin motivo es el que se aprende a
 * ignorar. «Autorizada» = ya instaló el freno alguna vez, o tiene una entrada `tycon-prod-*` en el
 * llavero propio (se pregunta si EXISTE, sin leer la clave ni abrir cuadro). Una máquina sin llavero que sólo tiene
 * clonado un repo que declara producción recibe el aviso de que falta el freno UNA vez, y queda sellado.
 *
 * CONTRA QUÉ COMPARA: contra lo PUBLICADO (`origin/main` del clon del arnés), no contra el disco —
 * un archivo retocado en el clon diría «actualizalo» y el instalador instalaría lo retocado.
 * Una versión instalada que coincide con una publicada ANTERIOR
 * es «quedó vieja» (rojo); una que no coincide con ninguna publicada es «alterada» (rojo). Y reverifica
 * las huellas de `/opt/tycon/huellas.json` contra los archivos instalados (AC 29). Compara el freno, la puerta, el
 * lanzador, la configuración administrada y las bibliotecas que el freno requiere
 * (`BIBLIOTECAS_DEL_FRENO`) — contra la COPIA PROPIA del freno (scripts/production/guard-libs/), no
 * contra las bibliotecas compartidas: un cambio en el resto del arnés no pide reinstalar.
 *
 * EN UNA VERSIÓN BAJADA: el arnés que corre no es un clon (`~/.tycon/harness`, sin git) y el freno se
 * instala desde ESA carpeta, que no trae los mismos bytes que el clon interno. La referencia pasa a ser la versión que
 * corre —su manifiesto, `.tycon-release.json`— y, para saber si lo instalado es lo que dejó el instalador, la constancia
 * que éste escribe como root (`/opt/tycon/production/installed-files.json`). Igual a la versión que corre: al día.
 * Distinto, pero igual a la constancia: quedó viejo. Distinto de las dos: alguien lo cambió.
 *
 * TAMBIÉN LEE `hook-errors.log`: el freno anota ahí cuando no pudo decidir. Un registro que nadie
 * mira no sirve de nada.
 *
 * EL RENOMBRE A INGLÉS: la carpeta del freno pasó de `scripts/produccion/` a `scripts/production/`
 * y varios archivos cambiaron de nombre. Una copia instalada ANTES del renombre coincide con una versión publicada de la
 * ruta VIEJA: por eso la historia se busca en la ruta nueva y en la vieja (el mapa, scripts/lib/renames.json), y esa
 * copia es «quedó viejo: reinstalalo», nunca «alguien lo cambió».
 *
 * Nunca bloquea nada: imprime y sale 0. Off: TYCON_PRODUCTION_NOTICE=0
 * A mano:  node production-notice.js --report        (dice todo, aunque esté bien)
 *          node production-notice.js --reindex --json (regenera el índice e imprime el resumen)
 */
'use strict';
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
// el arranque no espera este aviso: dice lo que dejó la mirada anterior y lanza la de ahora de fondo (scripts/lib/deferred-notice.js)
if (require.main === module) try { if (require('../lib/deferred-notice.js').deferred({ name: 'production-notice', script: __filename, repeat: true, backgroundEnv: { TYCON_PRODUCTION_NOTICE_TIMEOUT_MS: '55000' } })) return; } catch { /* sin la pieza, en línea */ }
const fs = require('fs');
const os = require('os');
const path = require('path');

// ── el tope del arranque ─────────────────────────────────────────────────────────────────────────────
// 🔴 El arranque espera al gancho más lento. En la medición del 3/12 (F19) este aviso se quedó 60 s colgado en 1 de 5
// arranques de la Mac, hasta el tope del gancho, y no se pudo reproducir. Lo que lanza a otros procesos ya tiene su tope,
// pero una lectura del disco o un proceso que no muere no lo tienen, y en el mismo proceso nada los puede cortar: ni
// un reloj, ni un hilo aparte (salir con un hilo trabado en una lectura también se cuelga). Por eso el arranque corre el
// chequeo en un proceso hijo y lo espera hasta TOPE_MS. Si termina, dice lo mismo que antes. Si no, lo mata con todo lo
// que lanzó, lo dice en un renglón y el arranque sigue: el próximo arranque vuelve a mirar. Si el hijo muere solo, lo
// dice también: un arranque callado es «el freno está bien».
// 🔴 Esto va ANTES de cargar nada más: las bibliotecas de abajo leen el disco al cargarse, y un cuelgue ahí, en el
// proceso del arranque, volvería a ser de 60 s. El arranque sale acá (el `return` de arriba del todo de un módulo).
// Sólo el arranque (sin argumentos): `--report` y `--reindex` los pide una persona y esperan. `--no-timeout` corre el
// chequeo en línea (es lo que corre el hijo). TYCON_PRODUCTION_NOTICE_TIMEOUT_MS cambia el tope, hasta 55 s (el del
// gancho es 60); con 0, en línea como antes.
const TOPE_MS = 8000;
const TOPE_MAXIMO_MS = 55000;
function topeDelArranque() {
  const v = process.env.TYCON_PRODUCTION_NOTICE_TIMEOUT_MS;   // nueva: sin nombre viejo
  if (v === undefined || String(v).trim() === '') return TOPE_MS;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, TOPE_MAXIMO_MS) : TOPE_MS;
}

/** Mata al hijo y a lo que él lanzó (un `git` o un `security` a mitad de camino): su grupo, o su árbol en Windows. */
function matarConTodo(hijo) {
  try {
    if (process.platform === 'win32') {
      require('child_process').spawnSync('taskkill', ['/pid', String(hijo.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 3000 });
    } else process.kill(-hijo.pid, 'SIGKILL');
  } catch (_) { /* ya no está */ }
  try { hijo.kill('SIGKILL'); } catch (_) { /* idem */ }
}

function conTope(tope) {
  const aMano = `A mano: node "${__filename}" --report`;
  let salida = '';
  let listo = false;
  let reloj = null;
  const terminar = (texto) => {
    if (listo) return;
    listo = true;
    clearTimeout(reloj);
    process.stdout.write(texto, () => process.exit(0));
  };
  let hijo;
  try {
    // su propio grupo (fuera de Windows): así se lo puede matar con lo que lanzó
    hijo = require('child_process').spawn(process.execPath, [__filename, '--no-timeout'],
      { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32' });
  } catch (e) {
    terminar(`🟠 freno de producción: no pude lanzar el chequeo (${e.code || e.message}); el próximo arranque lo vuelve a mirar. ${aMano}\n`);
    return;
  }
  reloj = setTimeout(() => {
    matarConTodo(hijo);
    const s = (tope / 1000).toLocaleString('es-AR', { maximumFractionDigits: 1 });
    terminar(`🟠 freno de producción: el chequeo no terminó en ${s} s y lo corté para no frenar el arranque; el próximo arranque lo vuelve a mirar. ${aMano}\n`);
  }, tope);
  hijo.stdout.on('data', (d) => { salida += d; });
  hijo.on('error', (e) => terminar(`${salida}🟠 freno de producción: no pude lanzar el chequeo (${e.code || e.message}); el próximo arranque lo vuelve a mirar. ${aMano}\n`));
  hijo.on('close', (codigo, senal) => {
    if (senal || codigo !== 0) terminar(`${salida}🟠 freno de producción: el chequeo se cortó solo (${senal || `salió ${codigo}`}) sin terminar de mirar. ${aMano}\n`);
    else terminar(salida);
  });
}

// apagado (TYCON_PRODUCTION_NOTICE=0, también con su nombre viejo), el hijo sale callado: lo decide él, que lee los dos
if (require.main === module && process.argv.length === 2 && topeDelArranque() > 0) {
  conTope(topeDelArranque());
  return;
}

// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const crypto = require('crypto');
const { spawnSync } = require('child_process');

// los nombres viejos de las variables y de las rutas: sin la biblioteca, sólo los nuevos
const legacy = (() => { try { return require(path.join(__dirname, '..', 'lib', 'legacy-names.js')); } catch { return null; } })();
const variable = (nombre) => (legacy ? legacy.readEnv(nombre, { where: 'scripts/hooks/production-notice.js' }) : process.env[nombre]);

const ARGS = process.argv.slice(2);
const REPORTE = ARGS.includes('--report');
const COMO_MODULO = require.main !== module;
if (!COMO_MODULO && variable('TYCON_PRODUCTION_NOTICE') === '0' && !REPORTE && !ARGS.includes('--reindex')) process.exit(0);

const HOME = process.env.HOME || os.homedir();
// La raíz alternativa se honra sólo si /opt/tycon no existe de verdad: es para las pruebas, no un
// interruptor (misma regla que la puerta y el freno).
const RAIZ = (!fs.existsSync('/opt/tycon') && process.env.TYCON_PROD_ROOT) ? process.env.TYCON_PROD_ROOT : '';
// 🔴 `RAIZ || '/'`: con la raíz vacía —o sea, en TODA máquina de verdad— `path.join('', 'opt', 'tycon')`
// da `opt/tycon`, una ruta RELATIVA al directorio donde corra el aviso. Resultado: el arranque gritaría
// «el freno NO está instalado» justo en las máquinas donde SÍ lo está, todos los días. No se vería en el
// banco porque ahí la raíz siempre viene puesta: la costura de prueba taparía el defecto.
const OPT = path.join(RAIZ || '/', 'opt', 'tycon');
const MANAGED_D = path.join(RAIZ || '/', 'Library', 'Application Support', 'ClaudeCode', 'managed-settings.d');
// el archivo administrado con su nombre de antes del renombre, si la máquina todavía no reinstaló
const MANAGED = [path.join(MANAGED_D, 'tycon-production.json'), path.join(MANAGED_D, 'tycon-produccion.json')]
  .find((f) => fs.existsSync(f)) || path.join(MANAGED_D, 'tycon-production.json');
const ARNES = process.env.TYCON_GUIDES_DIR || path.resolve(__dirname, '..', '..');   // este hook vive en el arnés: su ubicación
const SECURITY = path.join(RAIZ, 'usr', 'bin', 'security');
const LLAVERO_PROPIO = path.join(HOME, 'Library', 'Keychains', 'tycon-prod.keychain-db');
const INSTALADOR = path.join(ARNES, 'scripts', 'production', 'install-guard.command');
// En Windows el freno no se instala: el instalador es de Mac (`open`, la contraseña del Mac, /opt y /Library). Ahí el aviso
// no da el comando de Mac: dice que no se instala y desde dónde se toca producción. Se mira al juzgar, no al cargar, para
// que las pruebas simulen la plataforma.
const enWindows = () => process.platform === 'win32';
const TEXTO_WINDOWS = '🔴 esta máquina trabaja con un proyecto que tiene servidores de producción, y el FRENO DE PRODUCCIÓN no se instala en Windows.';
const TEXTO_WINDOWS_DONDE = '   No toques producción desde esta máquina: hacelo sólo desde una Mac con el freno instalado.';

const sha256 =(f) => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { return null; } };
const existe = (f) => { try { fs.statSync(f); return true; } catch { return false; } };

// 🔴 El instalador se ABRE solo, en vez de ser un comando que cada dev corre en su máquina. El arnés se instala a sí mismo en cada arranque; el
// freno tiene que entrar por el mismo camino. Lo único que no puede hacer es escribir la contraseña
// del Mac: por eso abre la ventana del instalador, que la pide, en vez de instalar en silencio. Una
// vez por día como mucho (un aviso que salta en cada sesión se cierra sin leer). Bajo la raíz de
// prueba no abre ninguna ventana, pero deja la constancia igual, que es lo que el banco mira.
// Off: TYCON_PRODUCTION_AUTOINSTALL=0.
const SELLO_INSTALADOR = path.join(stateDirOf(HOME), 'instalar-freno-abierto');
// el aviso de una sola vez de la máquina sin el llavero de producción (ver `soloPorRepo` en main)
const SELLO_SIN_LLAVERO = path.join(stateDirOf(HOME), 'aviso-freno-sin-llavero-dado');
function abrirInstalador() {
  if (variable('TYCON_PRODUCTION_AUTOINSTALL') === '0') return false;
  if (process.platform !== 'darwin') return false;
  // con una casa de prueba (la HOME no es la de la cuenta) el sello del día no está y se abriría en cada arranque: el
  // instalador es de la máquina. Con la raíz de prueba del freno (RAIZ) no se abre ninguna ventana y sólo queda el sello,
  // que es lo que miran sus pruebas: ahí sigue como siempre. Ver scripts/lib/sandbox-home.js
  try { if (!RAIZ && require(path.join(__dirname, '..', 'lib', 'sandbox-home.js')).isSandboxHome(HOME)) return false; } catch (_) { /* sin el ayudante: como siempre */ }
  const hoy = new Date().toISOString().slice(0, 10);
  try { if (fs.readFileSync(SELLO_INSTALADOR, 'utf8').trim() === hoy) return false; } catch { /* nunca se abrió */ }
  try { fs.mkdirSync(path.dirname(SELLO_INSTALADOR), { recursive: true }); fs.writeFileSync(SELLO_INSTALADOR, hoy + '\n'); } catch { return false; }
  if (!RAIZ && existe(INSTALADOR)) spawnSync('open', [INSTALADOR], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
  return true;
}
// Contra qué se compara lo instalado: en un clon, el propio árbol; en una versión bajada, el
// clon que la máquina declara mantener (`paths.maintained`), o ninguno — y entonces no se corre git sobre ~/.tycon ni se
// avisa «no pude leer lo publicado»: la comparación calla.
// 🔴 Esto vale cuando el arnés que corre es un CLON. Si es una versión bajada, lo instalado se juzga contra ella y no
// contra este clon (más abajo, `BAJADA`): el freno se instala desde la versión bajada, no desde el clon que se mantiene.
const PUBLICADO = (() => {
  try { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return fs.existsSync(lib) ? require(lib).maintainedDir(HOME, ARNES) : ARNES; } catch (_) { return ARNES; }
})();
const git = (args) => (PUBLICADO ? spawnSync('git', ['-C', PUBLICADO, ...args], { windowsHide: true, encoding: 'utf8', timeout: 5000 }) : { status: 1, stdout: '', stderr: 'sin clon que mantener' });

/**
 * Las rutas que tuvo `rutaEnRepo` antes del renombre a inglés, según el mapa: la de su entrada `file` y, si la carpeta
 * se renombró, la misma ruta en la carpeta vieja. Sin mapa (la copia pública), ninguna.
 */
function rutasViejas(rutaEnRepo) {
  let entradas = [];
  try { entradas = legacy ? legacy.usableEntries(legacy.loadMap()) : []; } catch { entradas = []; }
  const viejas = new Set();
  for (const e of entradas) {
    if (e.repo === 'agent-skills') continue;
    if (e.kind === 'file' && e.new === rutaEnRepo) viejas.add(e.old);
    if (e.kind === 'folder' && rutaEnRepo.startsWith(`${e.new}/`)) viejas.add(`${e.old}/${rutaEnRepo.slice(e.new.length + 1)}`);
  }
  viejas.delete(rutaEnRepo);
  return [...viejas];
}

/**
 * @param {string} [antes] de dónde lo copiaba el instalador antes de la copia propia (la biblioteca compartida): un freno
 *   instalado entonces coincide con una versión publicada de ESA ruta, y es «quedó viejo», no «alguien lo cambió»
 * @returns {'al-dia'|'vieja'|'alterada'|'sin-publicado'} estado de lo instalado contra origin/main
 */
function estadoContraPublicado(instalado, rutaEnRepo, antes) {
  // la huella de lo instalado se calcula acá, sin lanzar git: es la misma que da `git hash-object`
  const blob = blobSinGit(instalado);
  if (!blob) return 'alterada';
  const actual = git(['rev-parse', `origin/main:${rutaEnRepo}`]);
  if (actual.status !== 0) return 'sin-publicado';
  if (actual.stdout.trim() === blob) return 'al-dia';
  // 🔴 En la historia de la ruta NUEVA y de la VIEJA: `git log -- <ruta nueva>` no sigue el renombre,
  // así que una copia instalada antes de él no coincidiría con nada y se leería «alguien lo cambió». Lo mismo con la copia
  // propia: una biblioteca instalada antes de ella sale de la historia de la compartida.
  const rutas = [rutaEnRepo, ...rutasViejas(rutaEnRepo)];
  if (antes) rutas.push(antes, ...rutasViejas(antes));
  for (const ruta of rutas) {
    // las versiones publicadas de los últimos 100 commits que la tocaron, en UNA lectura: cada renglón «:modo modo
    // <antes> <después> M\t<ruta>» trae las huellas de las dos versiones (con `-m`, también la que dejó un merge). Un
    // `git rev-parse` por commit eran cientos de procesos en cada arranque con el freno viejo
    const hist = git(['log', '-m', '--raw', '--no-abbrev', '--format=', '-n', '100', 'origin/main', '--', ruta]);
    if (hist.status !== 0) continue;
    for (const renglon of hist.stdout.split('\n')) {
      const m = /^:\d+ \d+ ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) /.exec(renglon);
      if (m && (m[1] === blob || m[2] === blob)) return 'vieja';
    }
  }
  return 'alterada';
}

// ── la versión BAJADA ───────────────────────────────────────────────────────────────────────────────────
// 🔴 Comparar sólo contra `origin/main` del clon que la máquina mantiene (`paths.maintained`) diría en cada arranque «NO
// coincide con ninguna versión publicada… alguien lo cambió» a una máquina con el freno instalado desde la versión
// bajada: esa copia no trae los mismos bytes. Y sin clon declarado, la comparación callaría entera.
// Una versión bajada se reconoce igual que en el instalador: trae su manifiesto y no es un clon. Se mira el árbol de
// TYCON_GUIDES_DIR y el de este archivo (el arnés que corre), sin cargar nada: este aviso viaja suelto.
const MANIFIESTO_BAJADA = '.tycon-release.json';
const esVersionBajada = (dir) => !!dir && existe(path.join(dir, MANIFIESTO_BAJADA)) && !existe(path.join(dir, '.git'));
const BAJADA = [ARNES, path.resolve(__dirname, '..', '..')].find(esVersionBajada) || null;
// lo que el instalador dejó, escrito por root (install-guard.sh): la misma forma que el manifiesto, `files: [{ path, blob }]`
const CONSTANCIA_INSTALADO = path.join(OPT, 'production', 'installed-files.json');
// lo que el instalador estaba instalando cuando se cortó o falló (install-guard.sh, antes de la primera pieza): blobs
// ya verificados, varios por archivo
const CONSTANCIA_PENDIENTE = path.join(OPT, 'production', 'installed-files.pending.json');

/**
 * `ruta → Set de blobs` de la lista de lo que se estaba instalando, o null. Vale sólo un archivo común (no un enlace),
 * del mismo dueño que la constancia (root, fuera de las pruebas) y que nadie más escribe: uno ilegible o ajeno no cuenta,
 * y la pieza sigue saliendo cambiada.
 */
function pendienteDe(archivo, constancia = CONSTANCIA_INSTALADO) {
  try {
    const st = fs.lstatSync(archivo);
    if (!st.isFile() || (st.mode & 0o022) || st.uid !== fs.lstatSync(constancia).uid) return null;
    const j = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    if (!j || !Array.isArray(j.files)) return null;
    const m = new Map();
    for (const f of j.files) {
      if (!f || typeof f.path !== 'string' || typeof f.blob !== 'string') continue;
      if (!m.has(f.path)) m.set(f.path, new Set());
      m.get(f.path).add(f.blob);
    }
    return m;
  } catch { return null; }
}
const enPendiente = (pendiente, ruta, antes, blob) => !!pendiente
  && [ruta, antes].some((r) => r && pendiente.has(r) && pendiente.get(r).has(blob));

/** El blob de git de un archivo, calculado acá: una máquina con una versión bajada puede no tener git. */
function blobSinGit(archivo) {
  try { const d = fs.readFileSync(archivo); return crypto.createHash('sha1').update(`blob ${d.length}\0`).update(d).digest('hex'); } catch { return null; }
}

/** `ruta → blob` de un manifiesto o de la constancia del instalador; null si no se lee o no trae `files`. */
function blobsDe(archivo) {
  try {
    const j = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    if (!j || !Array.isArray(j.files)) return null;
    const m = new Map();
    for (const f of j.files) if (f && typeof f.path === 'string' && typeof f.blob === 'string') m.set(f.path, f.blob);
    return m;
  } catch { return null; }
}

/**
 * El estado de lo instalado en una versión bajada, que no tiene historia de git.
 * @param {Map<string,string>} corre lo que publica la versión que corre
 * @param {Map<string,string>|null} dejado lo que dejó el instalador; null = un freno instalado antes de la constancia
 * @param {string} [antes] la ruta de la biblioteca compartida de la que sale antes de la copia propia
 * @returns {'al-dia'|'vieja'|'alterada'|'sin-publicado'}
 */
function estadoContraVersionBajada(instalado, rutaEnRepo, corre, dejado, antes, pendiente = null) {
  const blob = blobSinGit(instalado);
  if (!blob) return 'alterada';
  const publicado = corre.get(rutaEnRepo);
  if (!publicado) return 'sin-publicado';
  if (publicado === blob) return 'al-dia';
  // Sin constancia no hay con qué decir «alguien lo cambió»: es un freno instalado antes de ella (o desde el clon) y lo que le toca es reinstalar, que la deja escrita. La puerta y el freno los cubren igual sus huellas.
  if (!dejado) return 'vieja';
  // una constancia de antes de la copia propia anota la biblioteca con la ruta de la compartida, de donde se copió
  const anotado = dejado.has(rutaEnRepo) ? dejado.get(rutaEnRepo) : (antes ? dejado.get(antes) : undefined);
  // la de una instalación que se cortó o falló a mitad: verificada, no cambiada a mano
  return anotado === blob || enPendiente(pendiente, rutaEnRepo, antes, blob) ? 'vieja' : 'alterada';
}

// El texto exacto: lo busca una prueba y lo lee la persona en cada arranque.
const AVISO_VIEJO = 'el freno quedó viejo: reinstalalo';

/**
 * ¿La actualización del arnés todavía no terminó? Cambia la versión bajada primero y graba el estado después del
 * aplicador: mientras el estado registre otro árbol que la carpeta, el instalador del freno frena (install-guard.sh).
 * Su candado no cuenta acá: lo toma también cada arranque del arnés, y con la carpeta y el estado de acuerdo reinstalar
 * es lo correcto (el instalador espera ese candado solo). → el por qué, o null. Un estado que no se lee no dice nada: el
 * aviso sale como siempre. El estado está en la carpeta del estado de la casa (tycon-home.js stateDir()).
 */
function actualizacionSinTerminar(bajada) {
  const limpio = (v) => String(v || '?').replace(/[^0-9A-Za-z._+-]/g, '').slice(0, 40) || '?';
  try {
    const s = JSON.parse(fs.readFileSync(path.join(stateDirOf(HOME), 'harness-state.json'), 'utf8'));
    const src = (Array.isArray(s && s.sources) ? s.sources : []).find((x) => x && x.kind === 'release');
    const m = JSON.parse(fs.readFileSync(path.join(bajada, MANIFIESTO_BAJADA), 'utf8'));
    if (src && typeof m.tree === 'string' && src.tree !== m.tree) {
      return `el arnés se está actualizando: la carpeta ya trae la versión ${limpio(m.version)} y el estado todavía registra la ${limpio(src.version)}`;
    }
  } catch (_) { /* sin estado o manifiesto legible */ }
  return null;
}

/**
 * Las bibliotecas que el freno INSTALADO requiere de verdad: dónde quedan en /opt/tycon y de qué
 * archivo del arnés salen. Un arnés que cambia sólo una de ellas (el lector de nombres, por ejemplo) deja al freno
 * instalado leyendo con la versión vieja, igual que si cambiara el hook: eso también es «quedó viejo».
 * No son todas las de `ARCHIVOS` del instalador, sólo las que el freno carga: el costo es
 * que un cambio en cualquiera de éstas pide reinstalar con sudo en cada máquina autorizada. La lista no se escribe de
 * memoria: `install-guard.test.sh` (T31c) corre el freno instalado con un trazador y exige que esta lista sea
 * exactamente lo que cargó. La de las constancias se compara por su nombre de hoy: el freno
 * la carga primero por ése y sólo si falta por el anterior (el instalador la deja con los dos).
 */
// 🔴 LA COPIA PROPIA: ese costo se pagaría casi en cada versión, porque las bibliotecas
// compartidas cambian todo el tiempo por motivos que no son del freno. Por eso `repo` es la copia del freno
// (scripts/production/guard-libs/), que cambia sólo cuando alguien lo decide (guard-libs-check.js); `antes` es la
// compartida de la que se copiaba hasta entonces: un freno instalado así se reconoce como «quedó viejo», no «alterado».
// Las piezas armadas son la excepción (`built`): el lector de comandos, las tres que dicen dónde está cada cosa
// (tycon-home, skills-dir, legacy-names) y guard-record. No tienen copia; el instalador copia la compartida sólo si su blob es el revisado
// para el freno (`reviewed` en guard-libs/sources.json), y el aviso la compara con ese `reviewed`, no con un archivo. Su
// `antes` es la ruta de la copia que tuvo: la constancia de un freno instalado entonces la nombra.
const COPIA_PROPIA = 'scripts/production/guard-libs/';
const FUENTES_DE_LA_COPIA = `${COPIA_PROPIA}sources.json`;
const BIBLIOTECAS_DEL_FRENO = [
  { opt: 'lib/shell-parse.js', repo: 'scripts/lib/shell-parse.js', antes: `${COPIA_PROPIA}lib/shell-parse.js`, built: true },
  { opt: 'production/production-index.js', repo: 'scripts/production/production-index.js' },
  { opt: 'lib/guard-record.js', repo: 'scripts/lib/guard-record.js', antes: `${COPIA_PROPIA}lib/guard-record.js`, built: true },
  { opt: 'lib/repos-root.js', repo: `${COPIA_PROPIA}lib/repos-root.js`, antes: 'scripts/lib/repos-root.js' },
  { opt: 'lib/tycon-config.js', repo: `${COPIA_PROPIA}lib/tycon-config.js`, antes: 'scripts/lib/tycon-config.js' },
  { opt: 'lib/legacy-names.js', repo: 'scripts/lib/legacy-names.js', antes: `${COPIA_PROPIA}lib/legacy-names.js`, built: true },
  { opt: 'lib/skills-dir.js', repo: 'scripts/lib/skills-dir.js', antes: `${COPIA_PROPIA}lib/skills-dir.js`, built: true },
  // dónde vive cada cosa en la máquina: tycon-config.js y skills-dir.js la cargan si está
  { opt: 'setup/harness/tycon-home.js', repo: 'scripts/setup/harness/tycon-home.js', antes: `${COPIA_PROPIA}setup/harness/tycon-home.js`, built: true },
];
/** Las bibliotecas del freno instaladas bajo `opt`, como las juzga el aviso: cada una con su ruta en /opt, que dice qué
 *  `reviewed` le toca a una pieza armada. */
function bibliotecasEn(opt) {
  return BIBLIOTECAS_DEL_FRENO.map((b) => ({ instalado: path.join(opt, b.opt), opt: b.opt, repo: b.repo, antes: b.antes, built: b.built, nombre: `la biblioteca ${path.basename(b.opt)}` }));
}
/** El `reviewed` de una pieza armada (por su ruta en /opt) en un texto de guard-libs/sources.json; null si no se lee o no
 *  lo trae. Sin la ruta de la pieza también es null: el aviso dice que no la pudo comparar, en vez de juzgarla contra
 *  el `reviewed` de otra. */
function revisadoDelLector(texto, copia) {
  if (typeof copia !== 'string' || !copia) return null;
  try {
    const f = (JSON.parse(texto).files || []).find((x) => x && x.copy === copia);
    return f && f.built === true && typeof f.reviewed === 'string' ? f.reviewed : null;
  } catch { return null; }
}
/**
 * El estado de una pieza armada: igual al `reviewed` publicado es al día; igual a lo que dejó el instalador (versión
 * bajada) o a una versión publicada de la compartida o de la copia que tuvo (clon), quedó viejo; otro, alguien lo cambió.
 * @param {{ bajada?: string, corre?: Map<string,string>, dejado?: Map<string,string>|null }} donde la versión bajada que
 *   corre, con su manifiesto y la constancia; sin `bajada`, el clon (origin/main)
 */
function estadoDelLectorArmado(instalado, b, { bajada, dejado, pendiente = null } = {}) {
  const blob = blobSinGit(instalado);
  if (!blob) return 'alterada';
  let texto = null;
  if (bajada) { try { texto = fs.readFileSync(path.join(bajada, FUENTES_DE_LA_COPIA), 'utf8'); } catch { texto = null; } }
  else { const r = git(['show', `origin/main:${FUENTES_DE_LA_COPIA}`]); texto = r.status === 0 ? r.stdout : null; }
  const revisado = texto === null ? null : revisadoDelLector(texto, b.opt);
  if (!revisado) return 'sin-publicado';
  if (revisado === blob) return 'al-dia';
  if (bajada) {
    if (!dejado) return 'vieja';
    const anotado = dejado.has(b.repo) ? dejado.get(b.repo) : dejado.get(b.antes);
    return anotado === blob || enPendiente(pendiente, b.repo, b.antes, blob) ? 'vieja' : 'alterada';
  }
  // en el clon, una versión publicada de la compartida o de la copia que tuvo es una que se revisó en su momento
  const e = estadoContraPublicado(instalado, b.repo, b.antes);
  return e === 'al-dia' ? 'vieja' : e;
}

// La única vez que pide reinstalar por la copia propia: un freno instalado antes de ella. Lo dice la constancia del
// instalador (sus rutas son las de la copia); sin constancia, o ilegible, es de antes.
const TEXTO_COPIA_PROPIA = '   Esta vez es por un cambio de fondo: desde esta versión el freno lleva su propia copia de las bibliotecas que usa. Después de reinstalar, sólo te va a pedir reinstalar cuando cambie el freno, no cada vez que cambia el resto del arnés.';
const instaladoConCopiaPropia = (dejado) => !!dejado && [...dejado.keys()].some((p) => p.startsWith(COPIA_PROPIA));

/**
 * El juicio del freno de esta máquina: `{ autorizada, avisos, lineas, viejo }`, o `{ autorizada: false, imprimir }` en
 * una máquina sin producción, o `{ reindex }` con `reindex: true`. No imprime ni corta el proceso. Con `soloLeer`
 * (el paso guiado, scripts/tools/prepare-machine.js) arma el índice sin guardarlo, no deja sellos y no abre el
 * instalador; el aviso de arranque lo llama sin `soloLeer`.
 */
function juzgar({ soloLeer = false, reporte = REPORTE, reindex = false } = {}) {
  const avisos = [];
  const lineas = [];
  const viejoLineas = [];
  let viejo = false;
  // ── 1. el índice (AC 2) ──────────────────────────────────────────────────────────────────────
  let indice = null;
  try {
    const mod = require(path.join(__dirname, '..', 'production', 'production-index.js'));
    indice = soloLeer ? mod.construir({ home: HOME }) : mod.guardar(mod.construir({ home: HOME }), HOME);
    // La configuración del arnés rota viaja en el índice y es un AVISO de cada arranque, tenga o
    // no freno esta máquina: sin esto, en una máquina autorizada sin otros avisos, el error queda mudo.
    for (const e of indice.errores || []) if (/configuración del arnés ROTA/.test(e.motivo)) avisos.push(`⚠ ${e.motivo}`);
  } catch (e) {
    avisos.push(`🟠 no pude regenerar el índice de servidores de producción: ${e.message}`);
  }
  if (reindex) {
    return { reindex: indice
      ? { raiz: indice.raiz, fuente: indice.fuente, catalogos: indice.catalogos.length, produccion: Object.values(indice.hosts).filter((h) => h.ambiente === 'produccion').length, memoria_alterada: indice.memoria_alterada, errores: indice.errores.length }
      : { error: 'no se pudo regenerar el índice' } };
  }

  // ── 2. ¿es una máquina autorizada? ───────────────────────────────────────────────────────────
  const instaladoAlgunaVez = existe(path.join(OPT, 'huellas.json')) || existe(path.join(OPT, 'bin', 'tycon-prod-sql'));
  const llaveros = indice ? [...new Set(Object.values(indice.hosts || {}).map((h) => h.llavero).filter(Boolean))] : [];
  let tieneClave = false; let llaveroIlegible = false;
  if (existe(LLAVERO_PROPIO) || RAIZ) {
    for (const ll of llaveros) {
      // Sin -w y sin -g: se pregunta si la entrada EXISTE; no se lee el secreto y no abre cuadro.
      const r = spawnSync(existe(SECURITY) ? SECURITY : '/usr/bin/security', ['find-generic-password', '-s', ll, LLAVERO_PROPIO], { windowsHide: true, encoding: 'utf8', timeout: 4000 });
      if (r.status === 0) { tieneClave = true; break; }
      // 44 = no está. Cualquier otra cosa es «no pude preguntar», que NO es «no autorizada».
      if (r.status !== 44) llaveroIlegible = true;
    }
  }
  // 🔴 Tener el llavero propio CREADO ya es ser una máquina de producción: se crea al cargar la
  // primera clave y no lo crea nada más. Si hiciera falta poder CONSULTARLO, un llavero
  // bloqueado (o un `security` que no contesta) dejaría a una máquina autorizada sin ninguno de estos
  // avisos —justo la que más los necesita—.
  // 🔴 Y tener en la máquina un repo que DECLARA un servidor de producción también alcanza: sumar a
  // alguien al freno con un instructivo deja sin freno y sin aviso, en silencio, a quien no lo sigue.
  // El arnés se lo dice solo: si trabajás en un proyecto con producción declarada,
  // el aviso de arranque te da el comando. Lo único que no se puede automatizar es la contraseña del
  // Mac que pide instalar (escribe en /opt y en /Library).
  const trabajaConProduccion = !!(indice && Object.values(indice.hosts || {}).some((h) => h.ambiente === 'produccion'));
  // 🔴 Sin el llavero de producción, el repo que declara producción es lo único que la hace «autorizada»: es la máquina
  // de cualquiera que tenga el proyecto clonado. Ahí el aviso sale UNA vez, con cómo instalar, y queda sellado; un aviso
  // que sale en cada arranque a quien no toca producción se aprende a ignorar. Con el llavero, o sin poder consultarlo
  // («no pude preguntar» no es «no tiene»), sale en cada arranque.
  const soloPorRepo = trabajaConProduccion && !instaladoAlgunaVez && !tieneClave && !existe(LLAVERO_PROPIO) && !llaveroIlegible;
  const sellado = soloPorRepo && existe(SELLO_SIN_LLAVERO);
  const autorizada = !sellado && (instaladoAlgunaVez || tieneClave || existe(LLAVERO_PROPIO) || trabajaConProduccion);
  if (!autorizada) {
    // La configuración del arnés rota se DICE aunque esta máquina no tenga producción: el resto de
    // los avisos del freno no aplican acá, éste sí — es un archivo de la máquina, no del freno.
    const imprimir = avisos.filter((a) => /configuración del arnés/.test(a));
    if (llaveroIlegible) imprimir.push('🟠 freno de producción: no pude consultar el llavero propio para saber si esta máquina tiene la clave de producción.');
    else if (reporte) imprimir.push(sellado
      ? 'freno de producción: esta máquina no tiene el llavero de producción y el aviso de que falta el freno ya salió una vez.'
      : 'freno de producción: esta máquina no está autorizada (sin freno instalado ni clave de producción): nada que avisar.');
    return { autorizada: false, imprimir, llaveroIlegible };   // el resto del equipo no recibe nada (AC 25)
  }
  if (llaveroIlegible) avisos.push('🟠 freno de producción: no pude consultar el llavero propio para saber si esta máquina tiene la clave de producción.');

  // ── 3. lo que tiene que estar, contra lo PUBLICADO ───────────────────────────────────────────
  const piezas = [
    { instalado: path.join(OPT, 'hooks', 'prod-access-guard.js'), repo: 'scripts/hooks/prod-access-guard.js', nombre: 'el freno' },
    { instalado: path.join(OPT, 'bin', 'tycon-prod-sql'), repo: 'scripts/production/tycon-prod-sql', nombre: 'la puerta' },
    { instalado: path.join(OPT, 'node-shim.sh'), repo: 'scripts/production/node-shim.sh', nombre: 'el lanzador del freno' },
    { instalado: MANAGED, repo: 'scripts/production/managed-settings.tycon-production.json.template', nombre: 'la configuración administrada' },
  ];
  const faltan = piezas.filter((p) => !existe(p.instalado));
  // las bibliotecas del freno: se comparan contra lo publicado como las piezas. Una que falta se dice
  // sólo si nada más pide reinstalar: en una copia de antes del renombre faltan por estar con su nombre viejo, y eso ya
  // lo dice «quedó viejo».
  const bibliotecas = bibliotecasEn(OPT);
  const bibliotecasFaltan = bibliotecas.filter((b) => !existe(b.instalado));
  const aMediasPorBibliotecas = () => avisos.push(`🔴 el freno está instalado A MEDIAS: falta ${bibliotecasFaltan.map((f) => f.nombre).join(', ')}. Reinstalalo: open ${INSTALADOR}`);
  let administradaVieja = false;   // la administrada es de antes del renombre: «quedó viejo» ya lo dice todo
  if (enWindows()) {
    // el freno no se instala en Windows: su instalador es de Mac y no hay comando que dar. Lo que sirve es decir
    // desde dónde se toca producción.
    avisos.push(TEXTO_WINDOWS);
    avisos.push(TEXTO_WINDOWS_DONDE);
  } else if (faltan.length === piezas.length) {
    avisos.push('🔴 el FRENO DE PRODUCCIÓN no está instalado en esta máquina, y esta máquina tiene acceso a producción.');
    avisos.push(`   Instalalo (pide tu contraseña del Mac, una vez): open ${INSTALADOR}`);
  } else if (faltan.length) {
    avisos.push(`🔴 el freno está instalado A MEDIAS: falta ${faltan.map((f) => f.nombre).join(', ')}. Reinstalalo: open ${INSTALADOR}`);
  } else {
    // contra qué se juzga cada pieza: la versión bajada que corre (sin git), o lo publicado del clon
    let estadoDe = null;
    let textoAlterada = 'el freno instalado NO coincide con ninguna versión publicada';
    let causaAlterada = 'alguien lo cambió, o se instaló desde un disco retocado';
    if (BAJADA) {
      const corre = blobsDe(path.join(BAJADA, MANIFIESTO_BAJADA));
      const dejado = blobsDe(CONSTANCIA_INSTALADO);
      const pendiente = pendienteDe(CONSTANCIA_PENDIENTE);
      if (!corre) {
        avisos.push(`🟠 no pude leer el manifiesto de la versión bajada del arnés (${path.join(BAJADA, MANIFIESTO_BAJADA)}): no puedo decir si el freno instalado está al día ni si alguien lo cambió.`);
        if (bibliotecasFaltan.length) aMediasPorBibliotecas();
      } else {
        // 🟠 una constancia que está y no se lee no es «no hay constancia»: sin esto, romperla callaba «alguien lo cambió»
        if (!dejado && existe(CONSTANCIA_INSTALADO)) avisos.push(`🟠 no pude leer la constancia de lo que dejó el instalador del freno (/opt/tycon/production/installed-files.json): no puedo decir si alguien cambió el freno. Reinstalalo: open ${INSTALADOR}`);
        estadoDe = (p) => (p.built ? estadoDelLectorArmado(p.instalado, p, { bajada: BAJADA, dejado, pendiente }) : estadoContraVersionBajada(p.instalado, p.repo, corre, dejado, p.antes, pendiente));
        textoAlterada = 'el freno instalado NO coincide con la versión del arnés que corre ni con lo que dejó el instalador';
        causaAlterada = 'alguien lo cambió';
      }
    } else if (!PUBLICADO) {
      // una máquina release corrida desde otro árbol y sin clon declarado: no hay con qué comparar y no es un rojo; sólo
      // lo que falta de verdad
      if (bibliotecasFaltan.length) aMediasPorBibliotecas();
    } else if (git(['rev-parse', '--verify', 'origin/main']).status !== 0) {
      // 🟠 y no una línea de pie: sin esto, «lo comparé y está al día» y «no pude compararlo» se veían
      // igual — el aviso callaba entero.
      avisos.push(`🟠 no pude leer lo publicado del arnés (origin/main en ${ARNES}): no puedo decir si el freno instalado está al día ni si alguien lo cambió.`);
      if (bibliotecasFaltan.length) aMediasPorBibliotecas();
    } else {
      estadoDe = (p) => (p.built ? estadoDelLectorArmado(p.instalado, p) : estadoContraPublicado(p.instalado, p.repo, p.antes));
    }
    if (estadoDe) {
      const comparadas = [...piezas, ...bibliotecas.filter((b) => !bibliotecasFaltan.includes(b))];
      const estados = comparadas.map((p) => ({ ...p, estado: estadoDe(p) }));
      const viejas = estados.filter((e) => e.estado === 'vieja');
      const alteradas = estados.filter((e) => e.estado === 'alterada');
      if (alteradas.length) {
        avisos.push(`🔴 ${textoAlterada} (${alteradas.map((a) => a.nombre).join(', ')}): ${causaAlterada}.`);
        avisos.push(`   Reinstalalo desde lo publicado: open ${INSTALADOR}`);
      } else if (viejas.length) {
        viejo = true;
        const desde = avisos.length;
        // con la actualización del arnés sin terminar, reinstalar ahora frena: se dice que se espere
        const sinTerminar = BAJADA ? actualizacionSinTerminar(BAJADA) : null;
        if (sinTerminar) {
          avisos.push(`🟠 el freno va a quedar viejo (${viejas.map((v) => v.nombre).join(', ')}): ${sinTerminar}.`);
          avisos.push(`   Cuando termine (node ${path.join(BAJADA, 'scripts', 'setup', 'harness.js')} update --check dice que está al día; si dice que esa versión ya falló, harness.js rollback), actualizalo: open ${INSTALADOR}`);
        } else {
          avisos.push(`🔴 ${AVISO_VIEJO} (${viejas.map((v) => v.nombre).join(', ')}): el arnés publicó una versión nueva.`);
          if (!instaladoConCopiaPropia(blobsDe(CONSTANCIA_INSTALADO))) avisos.push(TEXTO_COPIA_PROPIA);
          // con el permiso de actualizarse sola y la organización en «auto», el por qué del atraso:
          // se está actualizando, falló, está trabada, u otro instalador. Sin eso, la contraseña como siempre.
          const gun = require(path.join(__dirname, 'guard-update-notice.js'));
          const sola = existe(path.join(OPT, 'production', 'auto-update.json')) && gun.leerEleccion(ARNES).valor === 'auto';
          if (sola) avisos.push(`   ${gun.atraso({ prod: path.join(OPT, 'production'), arnes: BAJADA || ARNES }).texto}`);
          else avisos.push(`   Actualizalo (pide tu contraseña del Mac): open ${INSTALADOR}`);
        }
        viejoLineas.push(...avisos.slice(desde));
      } else if (bibliotecasFaltan.length) {
        aMediasPorBibliotecas();
      }
      // 🟠 lo que lo publicado no tiene NO se pudo comparar: sin esto se leería igual que «al día»
      const sinComparar = estados.filter((e) => e.estado === 'sin-publicado');
      if (sinComparar.length) avisos.push(`🟠 no pude comparar contra lo publicado: ${sinComparar.map((s) => s.nombre).join(', ')} (lo publicado del arnés no tiene ${sinComparar.length === 1 ? 'ese archivo' : 'esos archivos'}): no puedo decir si está al día ni si alguien lo cambió.`);
      administradaVieja = estados.some((e) => e.instalado === MANAGED && e.estado === 'vieja');
    }
    // las huellas de referencia contra los archivos instalados (AC 29)
    let huellas = null;
    try { huellas = JSON.parse(fs.readFileSync(path.join(OPT, 'huellas.json'), 'utf8')); } catch { /* abajo */ }
    if (!huellas) avisos.push('🔴 no pude leer /opt/tycon/huellas.json: el freno y la puerta no pueden verificar lo que ejecutan. Reinstalalo.');
    else {
      const distintas = Object.entries(huellas)
        .filter(([k]) => k.startsWith('/opt/tycon/'))
        .filter(([k, v]) => sha256(path.join(RAIZ, k)) !== v)
        .map(([k]) => k);
      if (distintas.length) avisos.push(`🔴 estos archivos instalados NO coinciden con su huella: ${distintas.join(', ')}. Reinstalá el freno.`);
    }
    if (!existe(path.join(OPT, 'bin', 'node'))) avisos.push('🔴 falta el intérprete de root (/opt/tycon/bin/node): el freno no puede correr. Reinstalalo.');
    if (!existe(path.join(OPT, 'bin', 'sqlcmd'))) avisos.push('🔴 falta el cliente de base de root (/opt/tycon/bin/sqlcmd): la puerta no puede consultar. Reinstalalo.');
    try {
      const m = JSON.parse(fs.readFileSync(MANAGED, 'utf8'));
      // 🔴 Se revisan TODAS las reglas, no sólo la de la puerta: sacarle a mano la del catálogo o la
      // de la memoria deja editar en silencio los archivos con los que el freno decide qué es
      // producción, y el aviso daba «bien» igual.
      const reglas = ((m.permissions || {}).ask || []).join(' ');
      // la puerta no tiene regla: su cuadro propio es la única ventana por consulta (una administrada que la siga teniendo
      // la trae de antes, y pide reinstalar por la huella, no por esto).
      // el catálogo con sus dos nombres; el índice y la memoria, sólo con el nuevo. Una administrada de antes del
      // renombre no los tiene, y eso ya lo dijo «quedó viejo»: no se suma otro aviso que parezca un toqueteo.
      const exigidas = administradaVieja ? [] : [
        ['firewall-rule', 'la que hace aprobar una regla de firewall de producción'],
        ['.tycon/production.json', 'la que hace aprobar un cambio del catálogo de servidores'],
        ['production-index.json', 'la que hace aprobar una edición del índice de producción'],
        ['production-memory.json', 'la que hace aprobar una edición de la memoria de producción'],
        ['.tycon/produccion.json', 'la que hace aprobar un cambio del catálogo con su nombre de antes del renombre'],
      ].filter(([clave]) => !reglas.includes(clave));
      if (exigidas.length) {
        avisos.push(`🔴 a la configuración administrada le faltan reglas del cuadro de aprobación: ${exigidas.map(([, q]) => q).join(' · ')}.`);
        avisos.push(`   Reinstalá el freno desde lo publicado: open ${INSTALADOR}`);
      }
    } catch { avisos.push('🔴 no pude leer la configuración administrada del freno.'); }
  }

  // ── 3b. si algo de arriba pide (re)instalar, la ventana del instalador se abre sola ──────────
  // Sin el llavero de producción no se abre: ese dev no toca producción, y la línea del aviso ya dice cómo instalarlo.
  if (!soloLeer && !soloPorRepo && avisos.some((a) => a.includes(INSTALADOR)) && abrirInstalador()) {
    avisos.push('   → Te abrí la ventana del instalador: sólo pide tu contraseña del Mac. (Una vez por día; off: TYCON_PRODUCTION_AUTOINSTALL=0)');
  }

  // ── 4. la memoria de producción alterada (queda a la vista hasta que se revise) ──────────────
  // En Windows no hay freno ni puerta que la lean, y el aviso de arriba ya manda a tocar producción desde una Mac
  if (indice && indice.memoria_alterada && !enWindows()) {
    avisos.push('🔴 la memoria de producción fue tocada a mano (su huella no cierra). Mientras tanto el freno no decide nada sobre bases.');
    // Este aviso llega con la actualización del arnés; la puerta, recién cuando la máquina reinstala. La opción se nombra
    // como la entiende la puerta instalada: se lee de su texto la que abre el modo de verificar (como install-guard.sh
    // mira si conoce --close-firewall). Sin puerta legible, la de hoy.
    let opcion = '--verify';
    try {
      const m = /^\s*(--[a-z-]+)\)\s+MODO=verificar\b/m.exec(fs.readFileSync(path.join(OPT, 'bin', 'tycon-prod-sql'), 'utf8'));
      if (m) opcion = m[1];
    } catch { /* sin puerta legible: la de hoy */ }
    if (opcion === '--verify') {
      avisos.push('   Si sólo se tocó lo de antes del renombre: /opt/tycon/bin/tycon-prod-sql --verify. Si no, revisala y bajá lo que corresponda con --reclassify <host>.');
    } else {
      avisos.push(`   Revisala y volvé a sellarla: /opt/tycon/bin/tycon-prod-sql ${opcion}`);
    }
  }

  // ── 5. lo que el freno no pudo decidir (el registro que nadie más lee) ───────────────────────
  try {
    const log = fs.readFileSync(path.join(stateDirOf(HOME), 'hook-errors.log'), 'utf8');
    const hoy = new Date().toISOString().slice(0, 10);
    const propias = log.split('\n\n').filter((l) => l.includes('prod-access-guard') && l.includes(hoy));
    if (propias.length) avisos.push(`🟠 el freno de producción no pudo decidir ${propias.length} vez(ces) hoy (frenó igual). Motivo en ~/.tycon/state/hook-errors.log`);
  } catch { /* no hay registro: bien */ }

  // ── 6. el pie: qué raíz de repos se usó y cuántos catálogos entraron ────────────────────────
  if (indice) {
    const prod = Object.values(indice.hosts || {}).filter((h) => h.ambiente === 'produccion').length;
    lineas.push(pieDeRaiz(indice, prod, process.cwd(), reporte));
    // los errores por repo nombran rutas de la raíz: con el mismo criterio que el pie, a una sesión de afuera sólo se le cuentan
    const errores = (indice.errores || []).filter((e) => !/configuración del arnés ROTA/.test(e.motivo));   // la config rota ya está en `avisos`
    if (reporte || sesionDentro(indice.raiz, process.cwd())) for (const e of errores) lineas.push(`   ⚠ ${e.repo}: ${e.motivo}`);
    else if (errores.length) lineas.push(`   ⚠ ${errores.length} proyecto(s) con su catálogo de servidores ilegible (el detalle, con --report)`);
    // sin catálogos en una máquina autorizada, TODO host se frena: eso se dice aunque no haya otro aviso
    if (!indice.catalogos.length) avisos.push('🟠 ningún proyecto de esta máquina declara servidores: TODO host de base se va a tratar como producción (¿la raíz de repos está bien?).');
  }

  if (!soloLeer && soloPorRepo && avisos.length) {
    try {
      fs.mkdirSync(path.dirname(SELLO_SIN_LLAVERO), { recursive: true });
      fs.writeFileSync(SELLO_SIN_LLAVERO, new Date().toISOString().slice(0, 10) + '\n');
      avisos.push(enWindows()
        ? '   Este aviso sale una sola vez.'
        : '   Este aviso sale una sola vez: esta máquina no tiene el llavero de producción. Si te toca producción, instalá el freno con el comando de arriba.');
    } catch { /* sin sello, vuelve a salir: mejor que callarlo */ }
  }
  return { autorizada: true, avisos, lineas, viejo, viejoLineas };
}

// El aviso de arranque: el juicio, impreso. Sale siempre 0.
function main() {
  const r = juzgar({ reindex: ARGS.includes('--reindex') });
  if (r.reindex) {
    console.log(ARGS.includes('--json') ? JSON.stringify(r.reindex, null, 2) : r.reindex);
    process.exit(0);
  }
  if (!r.autorizada) {
    for (const l of r.imprimir) console.log(l);
    process.exit(0);
  }
  if (r.avisos.length || REPORTE) {
    console.log('');
    if (!r.avisos.length) console.log('✅ freno de producción: instalado, al día y con sus huellas.');
    for (const a of r.avisos) console.log(a);
    for (const l of r.lineas) console.log(l);
  }
  process.exit(0);
}

/**
 * El pie del aviso: qué raíz de repos se usó. La ruta se nombra sólo si la sesión corre dentro de ella (o la pidió una
 * persona con --report): a una sesión que arrancó en otra carpeta, una copia de laboratorio por ejemplo, la ruta de la
 * raíz le indica dónde están los repos de verdad, y un modelo la tomó como su lugar de trabajo.
 */
function sesionDentro(raiz, cwd) {
  if (!raiz) return false;   // sin raíz de repos (el índice dice `sin-raiz`) no hay dentro
  const rel = path.relative(raiz, cwd);
  return !rel || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function pieDeRaiz(indice, prod, cwd, reporte) {
  if (!indice.raiz) return `   raíz de repos: ninguna (${indice.fuente || 'sin-raiz'}) · catálogos: ${(indice.catalogos || []).length} · servidores de producción conocidos: ${prod}`;
  const raiz = sesionDentro(indice.raiz, cwd) || reporte ? `${indice.raiz} (${indice.fuente})` : 'otra carpeta, fuera de la de esta sesión';
  return `   raíz de repos: ${raiz} · catálogos: ${indice.catalogos.length} · servidores de producción conocidos: ${prod}`;
}

if (COMO_MODULO) {
  // para las pruebas: el juicio contra lo publicado, sin correr el aviso
  module.exports = { abrirInstalador, juzgar, pieDeRaiz, TEXTO_WINDOWS, TEXTO_WINDOWS_DONDE, sesionDentro, estadoContraPublicado, estadoContraVersionBajada, blobsDe, rutasViejas, AVISO_VIEJO, BIBLIOTECAS_DEL_FRENO, bibliotecasEn, COPIA_PROPIA, revisadoDelLector, estadoDelLectorArmado, pendienteDe, TEXTO_COPIA_PROPIA, instaladoConCopiaPropia, actualizacionSinTerminar };
} else {
  try { main(); } catch (e) {
    // un aviso que se rompe no puede romper el arranque de la sesión
    console.log(`🟠 production-notice: no pude chequear el freno de producción (${e.message})`);
    process.exit(0);
  }
}
