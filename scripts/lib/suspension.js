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
 *
 * En esos repos dejan de frenar en la máquina (T-1295, decisión del dueño del 15/12) los frenos de `FRENOS_SALTEADOS`: el
 * turno pesado para correr pruebas y el paso «Preparar el pull request» antes de empujar, con su matriz de cierre y lo que
 * ella pide (el banco de controles); la corrida local de pruebas del camino corto la saca `short_path.harness_tests`
 * (T-1239). Lo que queda es la CI del pedido y el click del dueño para mezclar. Cada freno que deja pasar dice una línea y
 * lo anota con `anotarSalteado` en `<estado>/suspension/salteados.jsonl`. Para decidir al vencer, `report` cruza esas
 * anotaciones con los rojos de la CI de los pedidos del repo y mide, por sesión, el tiempo entre su último commit y el
 * empuje (la hora en que arrancó la CI de esa punta):
 *
 *   node scripts/lib/suspension.js report [--since AAAA-MM-DD] [--output <archivo>]
 *
 * Sin `--output`, el informe queda en `<estado>/suspension/informe.md`, que lee la coordinadora.
 *
 * La llave del dueño (T-1275, `deLaLlave`): la misma suspensión, puesta en esta máquina con un click del dueño en el
 * cuadro de una decisión, sin pedido al perfil ni pasar por los controles que suspende. La escribe sólo el guion
 * skills/tycon-pipeline/scripts/owner-key.js, en la carpeta protegida de las aprobaciones; `delPerfil` junta las dos, así
 * que todo freno que mira la suspensión mira también la llave. Excluye lo mismo que el perfil.
 *
 * El riesgo alto que suspende (`REGLAS_SUSPENDIDAS`, `cubreElRiesgo`): el de los controles y el del portón, el instalador
 * y sus migraciones. En esos repos guardarlo no pide revisores ni pase, el empuje sale sin carril y el camino corto lo
 * abre la coordinadora designada por delegación. Lo de producción que vive entre ellos (el freno de producción y su
 * registro, `sigueConPase`) sigue con revisores y pase. Lo sensible de esas reglas (firmas y frenos) también lo abre, lo
 * escribe y lo guarda el carril delegado, como el ok de guardar de una historia: una sola regla para los tres
 * (skills/tycon-pipeline/scripts/lib/adhoc-list.js `sensibleFueraDeLaSuspension`, T-1609).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { gitOrThrow } = require('./clean-git-env.js');

const MAX_DIAS = 7;

const SIGUEN_DEL_DUENO = Object.freeze([
  'emergency',
  'escape:merge-bypass', 'escape:external-pr', 'escape:origin-change', 'escape:global-git-config',
  // publicar un pedido del repo que entra sólo con el sí del dueño: la firma es ese sí, y la suspensión no lo da (T-1842)
  'escape:TYCON_PRIVATE_PR_PUBLISH',
  'designation-set', 'designation-withdraw', 'designation-confirm',
  // la llave misma: con la suspensión puesta, la coordinadora no se la alarga ni la pone en otro repo
  'owner-key',
  // pasar el tope del camino corto no está: la suspensión sola no lo da, porque quién firma (who-signs.js
  // `sobreCupoDeUnaPersona`) pide antes las dos mitades, el perfil que la nombra y la lista en los repos del arnés, y
  // con ellas el riesgo alto lo abre igual una persona (T-1946)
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
  // escrito así en los tres sistemas: git para Windows toma este texto por un archivo vacío, y no abre el `\\.\nul` de
  // os.devNull (sale con 128, y la suspensión no regiría en ningún repo)
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  let url;
  try {
    // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
    url = gitOrThrow(String(cwd), ['config', 'remote.origin.url'], { env, timeout: 5000 }).trim();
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

/** La suspensión que escribe el perfil del equipo, sola; sin poder leerlo, no rige. */
function soloDelPerfil({ env, home, arnes, ahora } = {}) {
  try {
    const r = require('./tycon-config.js').cargar({ ...(env ? { env } : {}), ...(home ? { home } : {}), ...(arnes ? { arnes } : {}) });
    return vigente((r.valores && r.valores.approvals) || {}, ahora);
  } catch (_) { return { activa: false }; }
}

/**
 * La llave del dueño (T-1275): la misma suspensión, puesta en esta máquina con un click del dueño, sin pedido al perfil.
 * Vive en `<estado>/owner-approvals/llave.json`, la carpeta que el freno de escrituras protege; la escribe sólo el guion
 * de la llave (skills/tycon-pipeline/scripts/owner-key.js) con la firma del dueño. Vale en esta máquina: en otra, otro click.
 */
const ARCHIVO_LLAVE = 'llave.json';
function rutaDeLaLlave(home) {
  let estado;
  try { estado = require('../setup/harness/tycon-home.js').stateDir(home || os.homedir()); } catch (_) {
    estado = path.join(home || os.homedir(), '.tycon', 'state');
  }
  return path.join(estado, 'owner-approvals', ARCHIVO_LLAVE);
}
/** Lo escrito en la llave, o null si no hay o no se lee. */
function leerLlave(home) {
  try { return JSON.parse(fs.readFileSync(rutaDeLaLlave(home), 'utf8')); } catch (_) { return null; }
}
/** La suspensión de la llave, como la de `vigente`, con `origen: 'llave'`. Sin llave, o con una que no vale, no rige. */
function deLaLlave({ home, ahora = new Date() } = {}) {
  const l = leerLlave(home);
  if (!l || typeof l !== 'object') return { activa: false };
  const v = vigente({ suspended_until: { until: l.until, repos: l.repos } }, ahora);
  return v.activa ? { ...v, origen: 'llave' } : { activa: false };
}

/**
 * Las dos suspensiones juntas: rige si rige una; los repos de las que rigen; `hasta`, la más lejana, y `porRepo`, la
 * fecha de cada repo (la más lejana de las que lo nombran), que es la que dice `hastaEn`.
 */
function juntar(a, b) {
  const rigen = [a, b].filter((x) => x && x.activa);
  if (!rigen.length) return a && a.hasta ? a : { activa: false };
  if (rigen.length === 1) return rigen[0];
  const porRepo = {};
  for (const x of rigen) {
    for (const r of x.repos) {
      const k = r.toLowerCase();
      if (!porRepo[k] || x.hasta > porRepo[k]) porRepo[k] = x.hasta;
    }
  }
  const repos = [...new Set(rigen.flatMap((x) => x.repos))];
  const hasta = rigen.map((x) => x.hasta).sort().pop();
  return { activa: true, hasta, repos, porRepo, origen: 'perfil y llave' };
}

/** La fecha hasta la que la suspensión `susp` rige en la carpeta `cwd`: la de su repo si las dos lo nombran distinto. */
function hastaEn(susp, cwd) {
  if (!susp || !susp.porRepo) return susp ? susp.hasta : undefined;
  const nombre = nombreDelRepo(cwd);
  return (nombre && susp.porRepo[nombre.toLowerCase()]) || susp.hasta;
}

/**
 * La suspensión que rige en esta máquina: la del perfil del equipo y la llave del dueño, juntas. La leen todos los frenos
 * que la miran; sin poder leer el perfil, rige sólo la llave.
 */
function delPerfil({ env, home, arnes, ahora } = {}) {
  let llave = { activa: false };
  try { llave = deLaLlave({ home, ...(ahora ? { ahora } : {}) }); } catch (_) { /* sin llave legible, no rige */ }
  return juntar(soloDelPerfil({ env, home, arnes, ahora }), llave);
}

/** Los frenos de la máquina que la suspensión deja pasar en sus repos, con lo que dicen al dejar pasar (T-1295). */
const FRENOS_SALTEADOS = Object.freeze({
  'turno-pesado': 'correr pruebas no pide el turno pesado de la coordinadora',
  'preparar': 'empujar no pide «Preparar el pull request» ni su matriz de cierre (ni el banco que ella pide)',
});

/**
 * Las reglas de riesgo alto (risk-paths.js) que la suspensión deja pasar en sus repos: los controles (T-1257) y el portón,
 * el instalador y sus migraciones (la CI prueba el instalador en Linux y Windows en cada pedido). Guardar no pide
 * revisores ni pase, el empuje sale sin carril y la coordinadora designada abre el camino corto por delegación.
 * Producción, seguridad y las demás reglas siguen como siempre.
 */
const REGLAS_SUSPENDIDAS = Object.freeze(['controles', 'porton-instalador-migracion']);
/**
 * Las reglas de riesgo alto que en el repo del arnés y en el de su perfil (who-signs.js `sinRevision`) guardan sin
 * revisores ni pase, sin fecha. Lo que no está acá los pide: producción, el instalador, las rutas sensibles y lo que no
 * se pudo medir. Vacía, todo los pide.
 */
const REGLAS_SIN_REVISION = Object.freeze(['controles']);
// lo de producción que vive entre los controles o el instalador (el freno de producción, sus copias y su registro, y los
// guiones que despliegan, anotan el despliegue o deciden la vuelta atrás, risk-paths.js RE_CONTROL_GRAVE): sigue con
// revisores y pase aun suspendido, y lo abre una persona (T-1609). Sus pruebas no
const RE_SIGUE_CON_PASE = Object.freeze([/(^|\/)prod-[^/]*$/i, /(^|\/)guard-record\.js$/i, /^scripts\/ci\/(deploy-plugin|deploy-record|rollback-guard)\.sh$/i]);
// la lista de los repos del arnés (team-repos.json) también sigue con pase: dice dónde la coordinadora pasa el tope del
// camino corto, y con la suspensión la ampliaría ella sola con un camino corto común (T-1946). Va aparte porque cuenta
// aunque la ruta pase por una carpeta de pruebas (un clon que cuelga de `~/test/`)
const RE_LISTA_DEL_ARNES = /(^|\/)team-repos\.json$/i;
const RE_PRUEBA = /(^|\/)(tests?|__tests__)\//i;

/** ¿El archivo `f` (ruta relativa o absoluta) es de producción, y sigue con pase aun suspendido? */
function sigueConPase(f) {
  const r = String((f && f.rel) || f || '').replace(/\\/g, '/');
  return RE_LISTA_DEL_ARNES.test(r) || (!RE_PRUEBA.test(r) && RE_SIGUE_CON_PASE.some((re) => re.test(r)));
}

/** ¿La suspensión cubre el riesgo de regla `regla` sobre `archivos`? Una regla de la lista y ningún archivo de producción. */
function cubreElRiesgo(regla, archivos = []) {
  return REGLAS_SUSPENDIDAS.includes(regla) && !(archivos || []).some(sigueConPase);
}

/** ¿El riesgo de regla `regla` sobre `archivos` guarda sin revisores ni pase, sin fecha? Con ningún archivo de producción. */
function guardaSinRevision(regla, archivos = []) {
  return REGLAS_SIN_REVISION.includes(regla) && !(archivos || []).some(sigueConPase);
}

/** ¿La suspensión del perfil rige en la carpeta `cwd`? `{ hasta }` o null; nunca tira. */
function rigeAqui({ cwd = process.cwd(), env, home, arnes, ahora } = {}) {
  try {
    const s = delPerfil({ env, home, arnes, ahora });
    return rigeEn(s, cwd) ? { hasta: hastaEn(s, cwd) } : null;
  } catch (_) { return null; }
}

/** La carpeta de lo que se anota mientras rige la suspensión. */
function carpeta(home) {
  let estado;
  try { estado = require('../setup/harness/tycon-home.js').stateDir(home || os.homedir()); } catch (_) {
    estado = path.join(home || os.homedir(), '.tycon', 'state');
  }
  return path.join(estado, 'suspension');
}
const ARCHIVO_SALTEADOS = 'salteados.jsonl';

/** Lo que git contesta en `dir`, o null. Sin las variables de git del ambiente. */
function gitEn(dir, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  // sin carpeta, null: sin `-C`, git contestaría por la carpeta del proceso
  if (typeof dir !== 'string') return null;
  try {
    return gitOrThrow(dir, args, { env, timeout: 5000, maxBuffer: 1024 * 1024 }).trim() || null;
  } catch (_) { return null; }
}

/**
 * Anota que el freno `freno` (una clave de `FRENOS_SALTEADOS`) dejó pasar en `cwd` por la suspensión: la hora, el repo,
 * la rama, la punta y la sesión. Es la medición que pide el dueño para decidir al vencer. Nunca tira: no poder anotar no
 * frena nada, y devuelve false.
 */
function anotarSalteado({ freno, cwd = process.cwd(), home, sid, ahora = new Date(), detalle } = {}) {
  try {
    const fila = {
      at: ahora.toISOString(),
      freno: String(freno),
      repo: nombreDelRepo(cwd),
      rama: gitEn(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']),
      cabeza: gitEn(cwd, ['rev-parse', 'HEAD']),
      sid: sid || process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_SESSION_ID || null,
      ...(detalle ? { detalle: String(detalle).slice(0, 200) } : {}),
    };
    const dir = carpeta(home);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, ARCHIVO_SALTEADOS), `${JSON.stringify(fila)}\n`);
    return true;
  } catch (_) { return false; }
}

/** Las anotaciones de `anotarSalteado`, las que se leen; las rotas se cuentan aparte. */
function leerSalteados(home) {
  let texto = '';
  try { texto = fs.readFileSync(path.join(carpeta(home), ARCHIVO_SALTEADOS), 'utf8'); } catch (_) { return { filas: [], rotas: 0 }; }
  const filas = [];
  let rotas = 0;
  for (const l of texto.split('\n')) {
    if (!l.trim()) continue;
    try { filas.push(JSON.parse(l)); } catch (_) { rotas += 1; }
  }
  return { filas, rotas };
}

// Cada trabajo rojo de la CI, con el freno de la máquina que lo habría atajado antes del empuje: las pruebas, la corrida
// local; el banco y los controles, la matriz de «Preparar». Lo que no se parece a ninguno queda sin freno: lo decide quien lee.
const TRABAJO_A_FRENO = [
  [/bench|banco|control/i, 'preparar'],
  [/test|prueba|suite|node|windows|coverage/i, 'pruebas-locales'],
];
const frenoDelTrabajo = (nombre) => (TRABAJO_A_FRENO.find(([re]) => re.test(String(nombre))) || [null, null])[1];

/** La diferencia en minutos entre dos horas ISO, o null. */
const minutos = (desde, hasta) => {
  const a = Date.parse(desde);
  const b = Date.parse(hasta);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 60000) : null;
};

/**
 * Arma el informe para decidir al vencer, con los datos ya leídos: `pedidos` [{ number, headRefName, title }], `corridas`
 * [{ pedido, sha, creada, conclusion, rojos: [nombre] }], `commits` { sha: horaDelCommit } y las anotaciones de
 * `anotarSalteado`. Devuelve el texto en markdown. Sin red: la lectura la hace `leerDeLaPlataforma`.
 */
function armarInforme({ desde, hasta, pedidos = [], corridas = [], commits = {}, salteados = [], rotas = 0, faltas = [] }) {
  const porRama = new Map();
  for (const s of salteados) {
    if (!s || !s.rama) continue;
    if (!porRama.has(s.rama)) porRama.set(s.rama, new Set());
    porRama.get(s.rama).add(s.freno);
  }
  const rojos = [];
  const esperas = [];
  for (const c of corridas) {
    const p = pedidos.find((x) => x.number === c.pedido);
    if (!p) continue;
    const saltados = porRama.get(p.headRefName) || new Set();
    for (const nombre of c.rojos || []) {
      const freno = frenoDelTrabajo(nombre);
      rojos.push({ pedido: p.number, rama: p.headRefName, sha: c.sha, trabajo: nombre, freno, salteado: !!freno && (saltados.has(freno) || freno === 'pruebas-locales') });
    }
    const m = commits[c.sha] ? minutos(commits[c.sha], c.creada) : null;
    if (m !== null && m >= 0) esperas.push({ sesion: String(p.headRefName).replace(/^wt\//, ''), pedido: p.number, minutos: m });
  }
  const l = [];
  l.push(`# La suspensión en el repo del arnés: qué se escapó y cuánto tarda empujar`);
  l.push('');
  l.push(`Desde el ${desde}${hasta ? ` hasta el ${hasta}` : ''}. Pedidos leídos: ${pedidos.length}. Frenos que dejaron pasar en la máquina: ${salteados.length}${rotas ? ` (y ${rotas} renglones que no se leen)` : ''}.`);
  if (faltas.length) l.push('', `No medido: ${faltas.join(' · ')}.`);
  l.push('', '## 1. Rojos de la CI que un freno salteado habría atajado antes', '');
  const atajables = rojos.filter((r) => r.salteado);
  if (!atajables.length) l.push('Ninguno.');
  else {
    l.push('| pedido | rama | trabajo rojo | freno que lo habría atajado |', '|---|---|---|---|');
    for (const r of atajables) l.push(`| #${r.pedido} | ${r.rama} | ${r.trabajo} | ${r.freno} |`);
  }
  const otros = rojos.filter((r) => !r.salteado);
  if (otros.length) l.push('', `Otros rojos, sin un freno salteado que los atajara: ${otros.map((r) => `#${r.pedido} ${r.trabajo}`).join(' · ')}.`);
  l.push('', '## 2. Minutos entre el último commit y el empuje, por sesión', '');
  if (!esperas.length) l.push('Sin datos.');
  else {
    const porSesion = new Map();
    for (const e of esperas) { if (!porSesion.has(e.sesion)) porSesion.set(e.sesion, []); porSesion.get(e.sesion).push(e.minutos); }
    l.push('| sesión | empujes | mediana (min) | máximo (min) |', '|---|---|---|---|');
    for (const [sesion, ms] of [...porSesion].sort()) {
      const o = [...ms].sort((a, b) => a - b);
      l.push(`| ${sesion} | ${o.length} | ${o[Math.floor((o.length - 1) / 2)]} | ${o[o.length - 1]} |`);
    }
  }
  const cuenta = {};
  for (const s of salteados) cuenta[s.freno] = (cuenta[s.freno] || 0) + 1;
  l.push('', '## 3. Cuántas veces dejó pasar cada freno', '');
  l.push(Object.keys(cuenta).length ? Object.entries(cuenta).map(([f, n]) => `- ${f}: ${n}`).join('\n') : 'Ninguna.');
  l.push('', 'Para decidir: «se queda para siempre», o «vuelve sólo el freno que atajó lo que se escapó» (la tabla 1).');
  return `${l.join('\n')}\n`;
}

/** Corre `gh` con `args` y devuelve su JSON, o tira con el motivo. */
function gh(args, cwd) {
  const salida = execFileSync('gh', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(salida || 'null');
}

/**
 * Lee de la plataforma del repo `cwd` los pedidos creados desde `desde`, las corridas de la CI de sus ramas (con sus
 * trabajos rojos) y la hora de cada punta. `{ pedidos, corridas, commits, faltas }`: lo que no se pudo leer va a `faltas`.
 */
function leerDeLaPlataforma({ cwd, desde }) {
  const faltas = [];
  let pedidos = [];
  try {
    pedidos = gh(['pr', 'list', '--state', 'all', '--limit', '300', '--search', `created:>=${desde}`, '--json', 'number,headRefName,title'], cwd) || [];
  } catch (e) { faltas.push(`los pedidos (${String(e.message).split('\n')[0]})`); }
  const corridas = [];
  const commits = {};
  for (const p of pedidos) {
    let runs = [];
    try {
      runs = gh(['run', 'list', '--branch', p.headRefName, '--limit', '50', '--json', 'databaseId,headSha,createdAt,conclusion,event'], cwd) || [];
    } catch (e) { faltas.push(`las ejecuciones de la CI de #${p.number} (${String(e.message).split('\n')[0]})`); continue; }
    for (const r of runs) {
      if (r.event && r.event !== 'pull_request' && r.event !== 'push') continue;
      let rojos = [];
      if (r.conclusion === 'failure') {
        try {
          const v = gh(['run', 'view', String(r.databaseId), '--json', 'jobs'], cwd) || {};
          rojos = (v.jobs || []).filter((j) => j.conclusion === 'failure').map((j) => j.name);
        } catch (e) { faltas.push(`los trabajos de la ejecución ${r.databaseId} (${String(e.message).split('\n')[0]})`); }
      }
      corridas.push({ pedido: p.number, sha: r.headSha, creada: r.createdAt, conclusion: r.conclusion, rojos });
      if (r.headSha && !commits[r.headSha]) {
        const hora = gitEn(cwd, ['show', '-s', '--format=%cI', r.headSha]);
        if (hora) commits[r.headSha] = hora;
      }
    }
  }
  return { pedidos, corridas, commits, faltas };
}

function main(argv) {
  if (argv[0] !== 'report') {
    process.stderr.write('uso: node scripts/lib/suspension.js report [--since AAAA-MM-DD] [--output <archivo>]\n');
    return 2;
  }
  const valor = (op) => { const i = argv.indexOf(op); return i > 0 ? argv[i + 1] : undefined; };
  const s = delPerfil();
  const { filas, rotas } = leerSalteados();
  const primera = filas.map((f) => f.at).filter(Boolean).sort()[0];
  const desde = valor('--since') || (primera ? primera.slice(0, 10) : new Date().toISOString().slice(0, 10));
  if (diaDelTexto(desde) === null) { process.stderr.write(`--since tiene que ser una fecha AAAA-MM-DD, no ${desde}\n`); return 2; }
  const leido = leerDeLaPlataforma({ cwd: process.cwd(), desde });
  const texto = armarInforme({ desde, hasta: s.hasta, salteados: filas, rotas, ...leido });
  const salida = valor('--output') || path.join(carpeta(), 'informe.md');
  fs.mkdirSync(path.dirname(salida), { recursive: true });
  fs.writeFileSync(salida, texto);
  process.stdout.write(`informe: ${salida}${leido.faltas.length ? ` (no medido: ${leido.faltas.length} cosas, dice cuáles)` : ''}\n`);
  return leido.faltas.length ? 3 : 0;
}

module.exports = { MAX_DIAS, SIGUEN_DEL_DUENO, ARCHIVO_LLAVE, rutaDeLaLlave, leerLlave, deLaLlave, juntar, hastaEn, soloDelPerfil, FRENOS_SALTEADOS, REGLAS_SUSPENDIDAS, REGLAS_SIN_REVISION, sigueConPase, cubreElRiesgo, guardaSinRevision, motivo, vigente, nombreDelRepo, rigeEn, delPerfil, rigeAqui, carpeta, anotarSalteado, leerSalteados, frenoDelTrabajo, armarInforme };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
