'use strict';
/**
 * suspension.js — el modo suspendido del arnés: `approvals.suspended_until` en el perfil del equipo (T-1257).
 *
 *   "suspended_until": { "until": "<AAAA-MM-DD>", "repos": ["<nombre del repo>"] }
 *
 * Mientras la fecha no pasó (se cuenta el día entero, en la hora de la máquina), en los repos de la lista el pase
 * adversarial no corre y la coordinadora designada firma por delegación cualquier firma, de cualquier nivel. En los demás
 * repos no cambia nada. Al pasar la fecha todo vuelve a como estaba, sin que nadie toque nada: la opción queda escrita y
 * no hace nada.
 *
 * Un repo se reconoce por el nombre de su origin (el último tramo de la dirección, sin `.git`), no por su carpeta: las
 * copias de trabajo tienen otro nombre. Sin carpeta, sin git o sin origin, el repo no está en la lista. Un fork con el
 * mismo nombre también cuenta: la lista nombra repos del equipo, y un fork no tiene la coordinadora ni el perfil.
 *
 * Una opción que no vale (por ejemplo, a 8 días porque la CI cuenta el día en otra hora) sólo deja de suspender: no rompe
 * la lectura de las demás firmas (delegated-signing.js, profileLists).
 *
 * Siguen siempre de una persona, aun suspendido: lo que pasa por encima del freno de seguridad o del de producción, lo
 * que saltea la CI de main (el portón que queda), y nombrar o retirar a la coordinadora (`SIGUEN_DEL_DUENO`).
 *
 * La fecha se acepta sólo a 7 días o menos de hoy (`MAX_DIAS`): una suspensión larga es un cambio de reglas, no una pausa.
 * Una fecha ya pasada vale (no hace nada): así el perfil no se rompe solo el día que vence.
 */

const { execFileSync } = require('child_process');

const MAX_DIAS = 7;

const SIGUEN_DEL_DUENO = Object.freeze([
  'emergency', 'escape:TYCON_SAFETY_OFF', 'escape:TYCON_PROD_LINT',
  'escape:merge-bypass', 'escape:external-pr', 'escape:origin-change', 'escape:global-git-config',
  'designation-set', 'designation-withdraw', 'designation-confirm',
]);

const FORMA = /^(\d{4})-(\d{2})-(\d{2})$/;
const NOMBRE_DE_REPO = /^[A-Za-z0-9._-]{1,100}$/;

/** El día de `fecha` (Date) como número de días, en la hora local: para comparar fechas sin la hora. */
const diaDe = (fecha) => Math.floor(Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()) / 86400000);

/** `AAAA-MM-DD` → número de días, o null si no es una fecha real. */
function diaDelTexto(texto) {
  const m = typeof texto === 'string' ? FORMA.exec(texto.trim()) : null;
  if (!m) return null;
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(Date.UTC(a, mes - 1, d));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== mes - 1 || f.getUTCDate() !== d) return null;
  return Math.floor(f.getTime() / 86400000);
}

const EJEMPLO = '{"until": "<AAAA-MM-DD>", "repos": ["<nombre del repo>"]}';

/** null si el valor vale hoy (`ahora`, Date); si no, el motivo. */
function motivo(valor, ahora = new Date()) {
  if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) return `tiene que ser un objeto como ${EJEMPLO}, no ${JSON.stringify(valor)}`;
  const otra = Object.keys(valor).find((k) => !['until', 'repos'].includes(k) && !k.startsWith('//') && !k.startsWith('_'));
  if (otra !== undefined) return `«${otra}» no es una clave de la suspensión (sólo until y repos)`;
  const dia = diaDelTexto(valor.until);
  if (dia === null) return `until tiene que ser una fecha AAAA-MM-DD, no ${JSON.stringify(valor.until)}`;
  const faltan = dia - diaDe(ahora);
  if (faltan > MAX_DIAS) return `${String(valor.until).trim()} está a ${faltan} días: la suspensión vale hasta ${MAX_DIAS} días desde hoy`;
  const r = valor.repos;
  if (!Array.isArray(r) || !r.length || !r.every((x) => typeof x === 'string' && NOMBRE_DE_REPO.test(x.trim()))) {
    return `repos tiene que ser una lista no vacía de nombres de repo (el de su origin), no ${JSON.stringify(r)}`;
  }
  return null;
}

/**
 * ¿Rige la suspensión, en algún repo? `approvals` es la sección ya leída del perfil. `{ activa, hasta?, repos? }`. Un
 * valor que no vale no suspende nada.
 */
function vigente(approvals, ahora = new Date()) {
  const v = approvals && typeof approvals === 'object' ? approvals.suspended_until : undefined;
  if (v === undefined || v === null || motivo(v, ahora)) return { activa: false };
  const hasta = String(v.until).trim();
  const repos = v.repos.map((x) => x.trim());
  return diaDelTexto(hasta) >= diaDe(ahora) ? { activa: true, hasta, repos } : { activa: false, hasta, repos };
}

/** El nombre del repo de la carpeta `cwd` por su origin, o null. */
function nombreDelRepo(cwd) {
  if (!cwd || typeof cwd !== 'string') return null;
  // sin las variables de git del ambiente ni la configuración global o del sistema: el agente las puede poner, y con
  // ellas un repo de producto diría que su origin es el del arnés
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = require('os').devNull;
  let url;
  try {
    url = execFileSync('git', ['-C', cwd, 'config', 'remote.origin.url'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 5000 }).trim();
  } catch (_) { return null; }
  const ultimo = url.replace(/[/\\]+$/, '').split(/[/\\:]/).pop() || '';
  const nombre = ultimo.replace(/\.git$/i, '');
  return NOMBRE_DE_REPO.test(nombre) ? nombre : null;
}

/** ¿La suspensión `susp` (la de `vigente`) rige en la carpeta `cwd`? Sin carpeta o fuera de la lista, no. */
function rigeEn(susp, cwd) {
  if (!susp || !susp.activa || !Array.isArray(susp.repos)) return false;
  const nombre = nombreDelRepo(cwd);
  return !!nombre && susp.repos.some((r) => r.toLowerCase() === nombre.toLowerCase());
}

/** La suspensión del perfil del equipo de este arnés; sin poder leerlo, no rige. */
function delPerfil({ env, home, arnes, ahora } = {}) {
  try {
    const r = require('./tycon-config.js').cargar({ ...(env ? { env } : {}), ...(home ? { home } : {}), ...(arnes ? { arnes } : {}) });
    return vigente((r.valores && r.valores.approvals) || {}, ahora);
  } catch (_) { return { activa: false }; }
}

module.exports = { MAX_DIAS, SIGUEN_DEL_DUENO, motivo, vigente, nombreDelRepo, rigeEn, delPerfil };
