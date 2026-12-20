#!/usr/bin/env node
/**
 * pr-one-per-repo-guard.js — freno: no disparar dos construcciones del mismo pipeline al mismo tiempo.
 *
 * 🔴 POR QUÉ EXISTE. La cola de Azure se llena por una misma causa, con dos variantes:
 *   · empujar de a poco a la misma rama (cada empujón encola una corrida y Azure no cancela la
 *     anterior), y
 *   · abrir una tanda de pull requests y después OTRA sobre los mismos repos, en vez de juntar los
 *     dos cambios en uno.
 * Una regla que hay que recordar no es un control: éste no depende de que nadie se acuerde.
 *
 * QUÉ HACE. Antes de que `az repos pr create` se ejecute, pregunta si ese repositorio ya tiene un
 * pull request abierto CON SU CONSTRUCCIÓN EN CURSO. Sólo entonces corta, y explica qué hacer.
 *
 * 🔴 QUÉ NO HACE, y es lo más importante: NO impide tener dos pull requests abiertos en
 * el mismo repo. Dos personas trabajando en cosas distintas del mismo repositorio es lo normal en un
 * equipo, y un freno que estorba el trabajo legítimo se apaga — y con él se pierde el caso que sí
 * importa. Bloquear ante CUALQUIER pull
 * request abierto impediría que un dev haga más de un PR por repo.
 *
 * 🔴 FALLA HACIA DEJAR PASAR, a propósito. Si no puede preguntar —sin credencial, sin `az`, la API
 * no contesta— NO bloquea: un freno que corta el trabajo cuando no pudo mirar se apaga en una tarde,
 * y con él se pierde el caso donde sí servía. Lo que no puede hacer es callarse: cuando no pudo
 * mirar, lo dice.
 *
 * EL TIEMPO SE REPARTE. Todas las consultas juntas tienen un tope, menor que el reloj del freno (`quedaMs`): con la
 * plataforma lenta y muchos pedidos abiertos, lo que no alcanzó a mirar se nombra y pasa, y lo que ya encontró
 * construyendo frena igual. Sin ese tope decide el reloj, que frena siempre, y reintentar da lo mismo.
 *
 * Salida: exit 2 bloquea (el comando no corre) · exit 0 deja pasar.
 * Encender (para una tanda de cambios en varios repos): TYCON_PR_ONE_PER_REPO=1 en una máquina, o
 * `switches.pr_one_per_repo: "on"` en el perfil del equipo para todas (la variable puesta gana).
 * Por default está APAGADO: en el día a día de un dev no tiene que estorbar.
 */
// ── red de arranque (8.159): un error que se le escapa a este freno (una pieza que falta, un módulo roto) no deja pasar
// callado. Queda en hook-errors.log, que el aviso de arranque de la sesión cuenta, y se le dice a la persona. Frenar o
// pasar no cambia: la salida 1 de antes también dejaba pasar, y un 2 ya decidido se respeta. Usa sólo módulos de Node,
// porque la pieza que falta puede ser cualquiera del arnés. El mismo texto en cada freno (hook-boot-net.test.js).
if (require.main === module) {
  process.on('uncaughtException', (e) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const nombre = path.basename(__filename);
    const frena = process.exitCode === 2;
    const que = String((e && e.message) || e).split('\n')[0].replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').slice(0, 300);
    try {
      // la carpeta del estado la decide el arnés (tycon-home.js, buscado hacia arriba desde este guion); sin él no se anota
      // y queda el aviso. Nunca se crea: que exista la casa propia cambia qué estado usa la máquina
      let dir = null;
      try {
        for (let d = __dirname, i = 0; i < 6 && !dir; i++, d = path.dirname(d)) {
          const lib = path.join(d, 'scripts', 'setup', 'harness', 'tycon-home.js');
          if (fs.existsSync(lib)) dir = require(lib).stateDir(os.homedir());
        }
      } catch (_) { dir = null; }
      if (dir && fs.existsSync(dir)) {
        fs.appendFileSync(path.join(dir, 'hook-errors.log'),
          `[${new Date().toISOString()}] ${nombre} ${frena ? 'FAILED CLOSED' : 'FAILED OPEN'}: se cayó sin revisar (${que})\n`);
      }
    } catch (_) { /* sin dónde anotarlo, queda el aviso */ }
    const aviso = `⚠️ TYCON ${nombre} se cayó y ${frena ? 'frenó' : 'dejó pasar sin revisar'}: ${que}. `
      + 'Reparalo: /tycon-harness dice si el arnés quedó bien instalado.';
    const escribio = (process.stdout.bytesWritten || 0) + (process.stdout.writableLength || 0) > 0;
    try { if (!frena && !escribio) fs.writeSync(1, `${JSON.stringify({ systemMessage: aviso })}\n`); } catch (_) { /* queda la salida de errores */ }
    try { fs.writeSync(2, `${aviso}\n`); } catch (_) { /* no hay otro canal */ }
    process.exit(frena ? 2 : 0);
  });
}
// ── fin de la red de arranque
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

// El reloj (skills/tycon-pipeline/scripts/lib/gate-clock.js): el análisis corre en un hilo y, si no alcanza a decidir en
// su tope (50 s, TYCON_PR_ONE_PER_REPO_TIMEOUT_S, de 1 a 50), el pedido no se abre. Sin el reloj, la herramienta lo
// cortaría a los 600 s y el pedido se abriría. Si la biblioteca del reloj no carga, decide como antes, sin reloj.
if (require.main === module && require('worker_threads').isMainThread) {
  let reloj = null;
  try { reloj = require('../../skills/tycon-pipeline/scripts/lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_PR_ONE_PER_REPO_TIMEOUT_S, 50),
      nombre: 'pr-one-per-repo-guard', que: 'el freno de un pedido por repo', siCae: 'pasa' });
    return;
  }
}
const { execFileSync } = require('child_process');
// `az` es un .cmd en Windows: se lanza por el ayudante común, que lo resuelve (portable-tools.js). En una copia suelta sin
// la skill del pipeline no está: ahí se lanza como siempre
function execTool(bin, args, opts) {
  let tools = null;
  try { tools = require('../../skills/tycon-pipeline/scripts/lib/portable-tools.js'); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; }
  return tools ? tools.execTool(bin, args, opts) : execFileSync(bin, args, { ...opts, windowsHide: true });
}
const fs = require('fs');

// El tope de todas las consultas: el 80 % del reloj, contado desde que arrancó el proceso. El resto queda para decidir.
const TOPE_DE_CONSULTAS_MS = (() => {
  let s = 50;
  try { s = require('../../skills/tycon-pipeline/scripts/lib/gate-clock.js').segundosDelReloj(process.env.TYCON_PR_ONE_PER_REPO_TIMEOUT_S, 50); } catch { /* sin reloj, el mismo tope */ }
  return s * 800;
})();
const POR_CONSULTA_MS = 30000;
/** Lo que queda del tope, en milisegundos; cero o menos, no se pregunta más. */
function quedaMs() { return Math.floor(TOPE_DE_CONSULTAS_MS - process.uptime() * 1000); }
/** Una consulta con `az`, cortada en su plazo o en lo que queda del tope. Sin tiempo no sale: el error trae `sinTiempo`. */
function consultarAz(args, cwd) {
  const queda = quedaMs();
  if (queda <= 0) throw Object.assign(new Error('se acabó el tiempo de las consultas'), { sinTiempo: true });
  return JSON.parse(execTool('az', args, { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: Math.min(POR_CONSULTA_MS, queda), ...(cwd ? { cwd } : {}) }) || '[]');
}

// 🔴 SE LEE LA ENTRADA ANTES DE DECIDIR NADA, incluso para apagarse. Salir sin drenar stdin le
// deja una tubería rota a quien escribe, y su comando falla por una razón que no tiene nada que ver
// con lo que este freno mira.
let payload; try { payload = fs.readFileSync(0, 'utf8'); } catch { process.exit(0); }

// 🔴 APAGADO POR DEFAULT. Esto NO es para el día a
// día de nadie: en el trabajo normal, dos pull requests con sus construcciones corriendo en el mismo
// repo es perfectamente sano, y un freno que estorba eso se apaga y se lleva puesto el caso que sí
// importa. El caso que sí importa es el trabajo de MUCHOS REPOS A LA VEZ —un cambio del arnés que
// toca los cinco productos, una tanda de arreglos de CI— donde abrir tandas encima de tandas llena
// la cola de Azure de la organización entera.
//
// Entonces: se enciende a propósito para ese tipo de trabajo, con TYCON_PR_ONE_PER_REPO=1 en una máquina,
// o para toda la organización mientras dure esa tanda (`switches.pr_one_per_repo: "on"` del perfil, desde
// el sitio). Para todos los demás no existe. Prendido por defecto bloquearía ante CUALQUIER pull request.
// La variable de la máquina, puesta con cualquier valor, gana: `1` lo enciende y otro valor lo apaga en esa
// máquina. Sin variable, manda el perfil; con la configuración rota, queda apagado como de fábrica y se avisa.
const varOnePerRepo = require('../lib/legacy-names.js').readEnv('TYCON_PR_ONE_PER_REPO', { where: 'scripts/hooks/pr-one-per-repo-guard.js' });
let encendidoPorLaOrganizacion = false;
if (varOnePerRepo === undefined || varOnePerRepo === '') {
  try {
    const st = require('../lib/tycon-config.js').switchState('pr_one_per_repo');
    if (st.warning) process.stderr.write(`${st.warning}\n`);
    encendidoPorLaOrganizacion = st.value === 'on';
  } catch { encendidoPorLaOrganizacion = false; }
}
if (varOnePerRepo !== '1' && !encendidoPorLaOrganizacion) process.exit(0);
let cmd = '';
let sesion; // la del evento, para la constancia; guard-record.js descarta una de otra forma
try { const ev = JSON.parse(payload || '{}'); cmd = (ev.tool_input || {}).command || ''; sesion = ev.session_id; } catch { process.exit(0); }

// Sólo mira la creación de un pull request. Actualizar, listar o abandonar no se tocan.
// 🔴 Se lee con el lector COMPARTIDO (el lector de `az` de su conector, pedido por `lib/command-readers.js`), no con un regex propio. Un lector
// casero que no entienda la forma `--org=…`, ni `--project="…"`, ni las formas cortas `-p/-r/-s/-t`
// cae en «sin datos» y sale 0 EN SILENCIO — verde sin haber mirado. El compartido existe
// porque un regex de una línea falla con facilidad.
let az = null;
let sinLector = null;
try { az = require('../lib/command-readers.js').lectorDe('az'); } catch (e) { sinLector = String((e && e.message) || e).slice(0, 200); }
// Sin el lector, ¿el comando puede crear, actualizar o completar un pedido? De más: el programa `az` o `gh` como palabra,
// az corrido por python (`-m azure.cli`), o un `repos … pr` o un `pr merge` en cualquier lugar; todo leído sin comillas
// ni barras (un nombre partido con comillas es el mismo programa para la terminal).
const puedeSerUnPedido = (texto) => {
  if (typeof texto !== 'string') return false;
  const t = texto.replace(/\\\r?\n/g, ' ').replace(/["'`\\]/g, '');
  return /(^|[^\w-])(az|gh)(\.exe|\.cmd)?([^\w-]|$)/i.test(t) || /azure\.cli/i.test(t) || /\brepos\b[\s\S]*\bpr\b/i.test(t) || /\bpr\s+merge\b/i.test(t);
};
// sin el lector no se sabe qué hace el comando: si nombra a `az` o a `gh`, frena con el motivo
if (sinLector) {
  if (puedeSerUnPedido(cmd)) {
    process.stderr.write(`[pr-uno-por-repo] 🔒 no pude leer el comando: ${sinLector}. Lo que no pude leer no está aprobado: revisá la instalación del arnés (el conector del lector) y repetí.\n`);
    process.exit(2);
  }
  process.exit(0);
}
// los prefijos que corren el resto de la orden: el pedido de un conector se lee detrás de ellos
const PREFIJOS_DE_ORDEN = new Set(['sudo', 'env', 'command', 'exec', 'nohup', 'time', 'nice']);
// las opciones de un solo guion que llevan valor, por prefijo: se saltean con su valor, porque si no el valor se toma
// por el programa y el pedido pasa sin mirar. Cada prefijo tiene las suyas (`sudo -S` no lleva valor y `env -S` sí)
const OPCIONES_CON_VALOR = {
  sudo: /^-[ugpChDRrtTU]$/,
  env: /^-[uC]$/,
  nice: /^-n$/,
  time: /^-[of]$/,
  exec: /^-a$/,
};
const constancia = require('../lib/guard-record.js');
// la regla de rutas, al leer el evento; si no carga, la carpeta como llegó (la lectura de antes)
const nativeEvent = (evento) => { try { return require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js').nativeEvent(evento); } catch (_) { return evento; } };
let cwdDelEvento = ''; try { cwdDelEvento = String(nativeEvent(JSON.parse(payload || '{}')).cwd || ''); } catch { /* sin cwd */ }

// Un `gh pr create`, o la capa de plataforma abriendo un pedido (`platform.js change-request open`). En GitHub la lista
// de pedidos del repo la pide la capa, que dice de cada uno si la validación de su punta está corriendo; un pedido de
// Azure abierto por la capa se mira con `az`, como un `az repos pr create`. Los `az repos pr create` de la misma línea
// se revisan después, igual que sin los otros.
const ordenes = ordenesDelComando(cmd, cwdDelEvento);
// el mismo pedido puede salir del comando y de su orden anidada (un `xargs` delante lo leen los dos lados): se mira una vez
const pedidosGh = [...new Map(ordenes.flatMap((o) => [...pedidosDeGitHub(o.texto, o.carpeta), ...pedidosDeOtrosConectores(o.texto, o.carpeta)])
  .map((p) => [JSON.stringify([p.repo, p.rama, p.donde]), p])).values()];
if (pedidosGh.length) revisarGitHub(pedidosGh).then(() => revisarAzure(), (e) => {
  console.error(`[pr-uno-por-repo] no pude mirar los pedidos de GitHub (${String((e && e.message) || e).slice(0, 80)}). No bloqueo, pero NO verifiqué.`);
  revisarAzure();
});
else revisarAzure();

/**
 * Las órdenes que da el lector común (`leerComando`), como texto para el lector de la plataforma: `[{ texto, carpeta }]`.
 * · La que corre directo va como está escrita (palabras crudas, con comillas y variables, y las asignaciones de
 *   delante): el lector de la plataforma sabe qué es literal y ve el prefijo TYCON_PR_BY_HAND=1.
 * · La que corre adentro de otra (`bash -c`, `eval`, un heredoc o una tubería a un shell, lo escrito y corrido) va con
 *   lo que el lector resolvió (las variables y los `$1` que se saben; lo que no, como una variable), con las
 *   asignaciones que lleva pegadas.
 * · La que corre detrás de otro programa (`xargs`, `find -exec`, `sudo`, `env -S "…"`) va desde su programa, sin las
 *   asignaciones de afuera: el prefijo va pegado a la orden que se juzga.
 * Lo que corre por `ssh`, `watch`, `trap` o `flock -c` adentro de un texto también se suma (antes no se seguía); con el
 * programa a la vista, alcanza con el comando escrito. Un mismo texto en la misma carpeta va una vez.
 */
function ordenesDeLaLectura(lectura) {
  const simple = /^[\w@%+=:,./-]+$/;
  const citar = (p) => (p === null || p === undefined ? '"$NO_SE_LEE"' : simple.test(p) ? p : `'${String(p).replace(/'/g, "'\\''")}'`);
  // una palabra escrita sin sus comillas ni sus barras (`"env"`, `\env` y `env` son el mismo programa)
  const sinComillas = (w) => String(w).replace(/["'\\]/g, '');
  const out = new Map();
  let afuera = [];   // las palabras escritas del último comando que corre directo
  for (const c of lectura.comandos) {
    if (!Array.isArray(c.palabras) || !c.palabras.length) continue;
    const crudas = Array.isArray(c.crudas) ? c.crudas : [];
    if (c.via === 'directo' || c.via === 'sustitucion') afuera = crudas;
    // sus palabras son las escritas si la primera escrita es el programa (o una variable que lo arma): una variable sin
    // comillas puede dar varias palabras (`$F`). Detrás de `xargs`, `find -exec`, `sudo` o `env -S` la primera es otra
    const pegada = crudas.length > 0 && (sinComillas(crudas[0]) === c.palabras[0] || /\$/.test(crudas[0]));
    // dónde está escrito el programa entre las palabras, seguido de lo mismo que corre (`sudo prog sub`; no el `prog` de
    // `env -u prog -S "prog …"`), o -1 si va adentro de un texto
    const k = pegada ? 0 : crudas.findIndex((w, i) => sinComillas(w) === c.palabras[0]
      && (c.palabras.length < 2 || (c.via === 'xargs' && i + 1 === crudas.length)
        || (i + 1 < crudas.length && (sinComillas(crudas[i + 1]) === c.palabras[1] || /\$/.test(crudas[i + 1])))));
    // con el programa a la vista detrás de un envoltorio (`command prog`, `sudo prog`, `watch prog`, `ssh h prog`), el comando
    // escrito ya lo dice, con su prefijo: no se suma otra orden. Detrás de `xargs` o `find -exec` sí, como hoy
    if (!pegada && k >= 0 && c.via === 'directo') continue;
    if (['watch', 'ssh', 'trap'].includes(c.via) && afuera.includes(c.palabras[0])) continue;
    // un envoltorio que corre un texto (`flock l -c '…'`) el lector lo lee como `sh -c '…'`: lo de adentro llega aparte
    if (!pegada && c.via === 'directo' && /^(sh|bash|zsh|dash)$/.test(String(c.palabras[0])) && c.palabras[1] === '-c') continue;
    // lo que `xargs` le pasa al programa es su entrada, no una orden: va sólo lo escrito
    let palabras = c.palabras;
    if (c.via === 'xargs' && k >= 0) palabras = c.palabras.slice(0, Math.max(1, crudas.length - k));
    const asignaciones = pegada ? (c.asignaciones || []).map((a) => `${a.nombre}=${a.valor}`) : [];
    const texto = [...asignaciones, ...(pegada && c.via === 'directo' ? crudas : palabras.map(citar))].join(' ');
    const clave = JSON.stringify([texto, c.carpeta]);
    if (!out.has(clave)) out.set(clave, { texto, carpeta: c.carpeta || null });
  }
  return [...out.values()];
}
/**
 * Lo que lee el lector de hoy (`comandosPorOtroPrograma` y `comandosAnidados`, del freno de escrituras), sumado a lo
 * del lector común: es la red mientras el común no lea todas las formas que el de hoy sí lee. Un texto con una variable
 * que no se sabe (`bash -c "… $T"`, `bash <<< "… $T"`, `C="…"; eval "$C"`), una palabra antes del `-c`
 * (`bash -O extglob -c '…'`), `bash /dev/stdin`, y shells o lanzadores que el común no sigue (`ash`, `mksh`,
 * `toybox sh`, `script … bash -c`). Con las dos lecturas el freno no deja pasar nada que hoy frena. Se va con T-998.
 */
function ordenesComoHoy(texto, cwd) {
  try {
    const g = require('../../skills/tycon-pipeline/scripts/on-bash-write-gate.js');
    const textos = [texto, ...g.comandosPorOtroPrograma(texto, cwd)];
    return [...new Set(textos.flatMap((t) => g.comandosAnidados(t)))].filter((t) => t !== texto);
  } catch { return []; }
}
/**
 * El comando y las órdenes que corre adentro, `[{ texto, carpeta }]`: el cuerpo de un `bash -c '…'` o un `eval`, la orden
 * de un `xargs` o un `find -exec`, lo que una tubería o un heredoc le da a un shell, lo escrito a un archivo y corrido.
 * Las dice el lector común de comandos (`leerComando`, scripts/lib/shell-parse.js), con el texto de cada una tal como está
 * escrita y la carpeta donde corre (null si no se sabe: su repo no se adivina). El comando escrito se lee entero, como
 * siempre, en la carpeta del evento. Si el lector no carga, sólo el comando: el pedido de adentro pasa sin mirar.
 */
function ordenesDelComando(comando, cwd) {
  const escrito = { texto: comando, carpeta: cwd || process.cwd() };
  // sin la palabra de crear en ningún lado no hay pedido adentro: no hace falta cargar la lectura
  if (!/\b(create|new|open)\b/.test(comando)) return [escrito];
  let lectura;
  const comoHoy = ordenesComoHoy(comando, escrito.carpeta).map((texto) => ({ texto, carpeta: escrito.carpeta }));
  // si el lector común se rompe, queda lo que lee el de hoy: el freno no afloja
  try { lectura = require('../lib/shell-parse.js').leerComando(comando, { cwd: escrito.carpeta }); } catch { return [escrito, ...comoHoy]; }
  return [escrito, ...ordenesDeLaLectura(lectura), ...comoHoy];
}

/**
 * Los pedidos que el comando abre en GitHub: `[{ repo, rama, donde }]` (repo null si no se sabe a qué repo va). `cwd`
 * null: no se sabe dónde corre, y el repo de la carpeta no se adivina.
 */
function pedidosDeGitHub(comando, cwd) {
  const out = [];
  if (/\bgh\b/.test(comando)) {
    let lista = [];
    try { lista = require('../lib/command-readers.js').lectorDe('gh').comandosGh(comando, 0, {}); } catch (e) {
      // no se pudo leer el `gh`: el pedido va sin repo, y la revisión dice que no verificó
      if (/\bpr\s+create\b/.test(comando)) out.push({ repo: null, rama: null, donde: `un gh pr create que no pude leer (${String((e && e.message) || e).slice(0, 60)})` });
    }
    for (const c of lista) {
      if (c.grupo !== 'pr' || c.verbo !== 'create') continue;
      let repo = c.repo && !c.repoDesconocido ? c.repo : null;
      if (!repo && !c.repoDesconocido && !c.cwdDesconocido && cwd !== null) repo = repoDeLaCarpeta(c.cds.length ? require('path').resolve(cwd || process.cwd(), ...c.cds) : (cwd || process.cwd()));
      const [org, nombre] = repo ? repo.split('/') : [];
      out.push({ repo: repo ? { platform: 'github', org, repo: nombre } : null, rama: c.head || null, donde: repo || '(el repo de la carpeta)' });
    }
  }
  if (/platform\.js/.test(comando)) {
    for (const seg of az.segmentos(comando)) {
      const t = seg.map((x) => x.texto);
      const i = t.findIndex((x) => /(^|[\\/])platform\.js$/.test(x));
      if (i < 0 || !(t[i + 1] === 'change-request.open' || (t[i + 1] === 'change-request' && t[i + 2] === 'open'))) continue;
      const valor = (n) => { const k = t.indexOf(n, i); return k >= 0 ? t[k + 1] : undefined; };
      // el repo se lee como lo lee la capa: `org/repo`, `grupo/sub/repo` (un repo en un namespace) o su identidad en JSON.
      // Si la capa no carga, el pedido va sin repo: la revisión dice que no verificó, y sigue con los de Azure de la línea
      let P = null;
      try { P = require('../lib/platform/platform.js'); } catch { P = null; }
      const crudo = valor('--repo');
      const leido = crudo && P ? P.repoOf(crudo) : null;
      const repo = leido && typeof leido === 'object' && typeof leido.repo === 'string' && (typeof leido.org === 'string' || typeof leido.namespace === 'string') ? leido : null;
      let args = {};
      const a = valor('--args');
      try { args = a ? JSON.parse(a.startsWith('@') ? fs.readFileSync(require('path').resolve(cwd || process.cwd(), a.slice(1)), 'utf8') : a) : {}; } catch {
        // sin los argumentos no se sabe la rama propia: cualquier pedido abierto contaría como otro
        args = null;
      }
      const donde = repo ? P.nameOf(repo) : '(un repo que no pude leer)';
      if (!args) out.push({ repo: null, rama: null, donde: `${donde}, cuyos argumentos (${String(a).slice(0, 80)}) no pude leer` });
      else out.push({ repo, rama: args.sourceBranch || null, donde });
    }
  }
  return out;
}

/**
 * Los pedidos que el comando crea con el comando crudo de otro conector (los que declara en `changeRequestCommands` y
 * terminan en crear): `[{ repo, rama, donde }]`. Los de GitHub y los de Azure ya se leen arriba y en `revisarAzure`. El
 * repo sale de `-R`/`--repo` o, sin él, del remoto de la carpeta; sin ninguno, va sin repo y la revisión dice que no
 * verificó (también si `cwd` es null: no se sabe dónde corre). Sin la lista de los conectores no se lee ninguno.
 */
function pedidosDeOtrosConectores(comando, cwd) {
  let P;
  let crean;
  try {
    P = require('../lib/platform/platform.js');
    crean = P.rawCommands().filter((d) => d.changeRequest && !['github', 'azure-devops'].includes(d.name) && /^(create|new)$/.test(d.words[d.words.length - 1]));
  } catch { return []; }
  const out = [];
  for (const seg of az.segmentos(comando)) {
    const t = seg.map((x) => x.texto);
    let i = 0;
    // lo que va delante del programa: variables y los prefijos que corren el resto (`sudo -E`, `env -i A=b`, `nice -n 5`)
    while (i < t.length) {
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i])) { i++; continue; }
      if (!PREFIJOS_DE_ORDEN.has(t[i])) break;
      const conValor = OPCIONES_CON_VALOR[t[i]];
      for (i++; i < t.length && /^-/.test(t[i]); ) i += conValor && conValor.test(t[i]) ? 2 : 1;
    }
    const bin = require('path').basename(String(t[i] || '').replace(/\\/g, '/')).replace(/\.(exe|cmd)$/i, '');
    for (const d of crean) {
      if (d.words[0] !== bin) continue;
      // las palabras del comando son las primeras sin guion, saltando una opción y su valor: `mr list --title create`
      // no crea, `-R acme/x mr create` sí. Una opción seguida de la palabra que se espera se toma sin valor
      const esperadas = d.words.slice(1);
      let n = 0;
      for (let j = i + 1; j < t.length && n < esperadas.length; j++) {
        if (t[j].startsWith('-')) {
          if (!t[j].includes('=') && !/^-[A-Za-z]./.test(t[j]) && t[j + 1] !== esperadas[n]) j++;
          continue;
        }
        if (t[j] !== esperadas[n]) break;
        n++;
      }
      if (n < esperadas.length) continue;
      const valor = (...nombres) => {
        for (let k = i + 1; k < t.length; k++) {
          for (const n of nombres) {
            if (t[k] === n) return t[k + 1];
            if (n.startsWith('--') && t[k].startsWith(`${n}=`)) return t[k].slice(n.length + 1);
            // la opción corta con el valor pegado: `-R=acme/x`, `-Racme/x`
            if (!n.startsWith('--') && t[k].length > 2 && t[k].startsWith(n)) return t[k].slice(2).replace(/^=/, '');
          }
        }
        return undefined;
      };
      const crudo = valor('-R', '--repo');
      let repo = null;
      if (crudo && !/[$`]/.test(crudo)) {
        const leido = P.repoOf(crudo);
        repo = leido && typeof leido === 'object' && typeof leido.repo === 'string' ? { platform: d.name, ...leido } : null;
      } else if (!crudo && cwd !== null) {
        try {
          const url = execFileSync('git', ['-C', cwd || process.cwd(), 'remote', 'get-url', 'origin'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim();
          repo = P.identityOfRemoteUrl(url) || null;
          // sin el repo en la lista del equipo, el camino del remoto: `git@servidor:grupo/sub/repo.git`
          if (!repo) {
            const camino = url.replace(/^[a-z+]+:\/\/[^/]+\//i, '').replace(/^[^@/]+@[^:]+:/, '').replace(/\.git$/, '').replace(/\/+$/, '');
            const leido = /^[\w.-]+(\/[\w.-]+)+$/.test(camino) ? P.repoOf(camino) : null;
            repo = leido && typeof leido === 'object' && typeof leido.repo === 'string' ? { platform: d.name, ...leido } : null;
          }
        } catch { repo = null; }
      }
      const donde = repo ? P.nameOf(repo) : (crudo || '(el repo de la carpeta)');
      out.push({ repo, rama: valor('-s', '--source-branch', '-H', '--head') || null, donde: repo ? donde : `${donde}, en un ${d.words.join(' ')}` });
      break;
    }
  }
  return out;
}

// ── LA PRIORIDAD DE UN MODO ──
// Una sesión con prioridad (`ofSession` de work-priority.js) a la que frena una construcción en curso deja su espera en
// `<estado>/coordination/pr-waits/<huella del repo>-<sesión>.json` (`{ sid, origen, desde }`). Mientras esa espera valga
// —su sesión viva, de menos de una hora y con la prioridad vigente al leerla: el archivo solo no prueba nada—, ninguna otra
// sesión abre un pedido en ese repo, aunque nada construya; de dos con prioridad, pasa la más vieja. Al pasar, la sesión
// borra su espera. Leer las esperas es leer archivos locales: si no se puede, se dice y no frena (falla hacia dejar pasar).
// Lo que ya construye no se corta. Todo va en funciones: el freno corre de arriba abajo y revisa antes de llegar acá.
/** work-priority.js, una vez por corrida; si no carga, null y se dice (no se mira la prioridad). */
function wp912() {
  if (wp912.v !== undefined) return wp912.v;
  try { wp912.v = require('../lib/work-priority.js'); } catch (e) {
    wp912.v = null;
    console.error(`[pr-uno-por-repo] no pude cargar la prioridad de los modos (${String((e && e.message) || e).slice(0, 80)}): esta vez no la miro.`);
  }
  return wp912.v;
}
/** La sesión del evento, si sirve de nombre de archivo. */
function sesionSegura() { return typeof sesion === 'string' && /^[\w-]{1,100}$/.test(sesion) ? sesion : null; }
/** La prioridad de la sesión del evento en el repo `origen` (la de un cambio suyo en ese repo), una vez por repo y corrida. */
function prioridadMia(origen) {
  const vistas = prioridadMia.v || (prioridadMia.v = new Map());
  if (vistas.has(origen)) return vistas.get(origen);
  vistas.set(origen, null);
  if (!wp912() || !sesionSegura()) return null;
  try {
    const p = wp912().ofSession({ casa: require('os').homedir(), sid: sesionSegura(), origen });
    if (p.problema) console.error(`[pr-uno-por-repo] ${p.problema}: no cuenta como prioridad.`);
    vistas.set(origen, p.prioridad ? p : null);
  } catch (e) { console.error(`[pr-uno-por-repo] no pude leer la prioridad de esta sesión (${String((e && e.message) || e).slice(0, 80)}).`); }
  return vistas.get(origen);
}
function carpetaDeEsperas() { return require('path').join(require('../setup/harness/tycon-home.js').stateDir(require('os').homedir()), 'coordination', 'pr-waits'); }
function huellaDelRepo(origen) { return require('crypto').createHash('sha256').update(String(origen)).digest('hex').slice(0, 16); }
/** El nombre de una sesión, de su archivo de Claude Code; si no está, el id. */
function nombreDeSesion(sid) {
  try {
    const dir = require('path').join(require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').claudeDir(require('os').homedir()), 'sessions');
    for (const n of fs.readdirSync(dir)) {
      if (!n.endsWith('.json')) continue;
      let s; try { s = JSON.parse(fs.readFileSync(require('path').join(dir, n), 'utf8')); } catch { continue; }
      if (s && s.sessionId === sid && typeof s.name === 'string' && s.name.trim()) return s.name.trim().slice(0, 60);
    }
  } catch { /* sin la carpeta de las sesiones, el id */ }
  return sid;
}

/**
 * Lo que la prioridad cambia para un pedido al repo `origen` (la clave de `originOf`; null si no se sabe): `{ espera,
 * linea }`. `espera` es la sesión con prioridad que va primero (`{ nombre, desde }`) si no es ésta: frena aunque nada
 * construya. `linea` es la que suma el freno a una sesión con prioridad que frena una construcción. Anota la
 * espera de esta sesión, y descarta las que ya no valen.
 */
function prioridadDelRepo(origen, construye) {
  const nada = { espera: null, linea: null };
  const WP = origen ? wp912() : null;
  if (!WP) return nada;
  const me = sesionSegura();
  const casa = require('os').homedir();
  const ahora = Date.now();
  const path = require('path');
  const dir = carpetaDeEsperas();
  const h = huellaDelRepo(origen);
  let nombres = [];
  try { nombres = fs.readdirSync(dir); } catch (e) {
    if (e.code !== 'ENOENT') { console.error(`[pr-uno-por-repo] no pude leer las esperas con prioridad (${e.code || e.message}): no las cuento.`); return nada; }
  }
  const validas = [];
  for (const n of nombres) {
    if (!n.startsWith(`${h}-`) || !n.endsWith('.json')) continue;
    const f = path.join(dir, n);
    let w;
    try { w = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.error(`[pr-uno-por-repo] no pude leer la espera ${n} (${e.code || 'no es JSON'}): no la cuento.`); continue; }
    const desde = Date.parse(w && w.desde);
    // la prioridad cuenta sólo en el repo de un cambio suyo: la de otro repo no frena acá
    const suya = w && typeof w.sid === 'string' ? WP.ofSession({ casa, sid: w.sid, now: ahora, origen }) : null;
    // sin poder leer su prioridad no se sabe si la espera vale: se dice, no cuenta y queda para la próxima
    if (suya && suya.problema && !suya.prioridad) {
      if (!prioridadDelRepo.dicho) { prioridadDelRepo.dicho = true; console.error(`[pr-uno-por-repo] ${suya.problema}: la espera ${n} no cuenta esta vez.`); }
      continue;
    }
    const vale =w && w.origen === origen && Number.isFinite(desde) && ahora - desde >= 0 && ahora - desde < 3600000
      && suya && WP.sesionViva(casa, w.sid) && suya.prioridad === true;
    if (!vale) { try { fs.rmSync(f, { force: true }); } catch { /* se vuelve a descartar en la próxima */ } continue; }
    validas.push({ sid: w.sid, desde });
  }
  validas.sort((a, b) => a.desde - b.desde);
  const primera = validas[0];
  const yo = prioridadMia(origen);
  const mia = me ? path.join(dir, `${h}-${me}.json`) : null;
  if (mia) (prioridadDelRepo.mias = prioridadDelRepo.mias || []).push(mia);
  const antes = primera && primera.sid !== me ? primera : null;
  // la sesión con prioridad frenada (por una construcción o por la espera de otra más vieja) anota la suya, que conserva
  // el `desde` de la primera vez: así queda delante de las sin prioridad y detrás de la más vieja
  if (yo && mia && (construye || antes) && !validas.some((v) => v.sid === me)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${mia}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify({ sid: me, origen, desde: new Date(ahora).toISOString() })}\n`);
      fs.renameSync(tmp, mia);
    } catch (e) { console.error(`[pr-uno-por-repo] no pude anotar la espera con prioridad (${e.code || e.message}): los demás no la ven.`); }
  }
  const linea = yo && construye ? `tu tarea tiene prioridad (modo ${String(yo.nombre || yo.modo).slice(0, 40)}): reintentá cuando termine esa construcción; mientras tanto este freno no deja abrir otro pedido sin prioridad en este repo` : null;
  if (antes) return { espera: { nombre: nombreDeSesion(antes.sid), desde: antes.desde }, linea };
  if (linea) return { espera: null, linea };
  return nada;
}
/** El comando pasa y la sesión abre su pedido: sus esperas en esos repos no tienen que frenar a las demás. */
function borrarMisEsperas() {
  for (const f of prioridadDelRepo.mias || []) { try { fs.rmSync(f, { force: true }); } catch { /* vence sola a la hora */ } }
}
/**
 * ¿Hay alguna ficha con prioridad en la máquina? Sin ninguna, el freno no arma la clave del repo: ni lee el origin ni la
 * configuración de la extensión, ni avisa lo que no pudo leer (hace lo mismo que sin la prioridad). Una vez por corrida.
 */
function hayPrioridad() {
  if (hayPrioridad.v !== undefined) return hayPrioridad.v;
  try { hayPrioridad.v = Boolean(wp912() && wp912().anyPriority({ casa: require('os').homedir() })); } catch (e) {
    console.error(`[pr-uno-por-repo] no pude leer si hay fichas con prioridad (${String((e && e.message) || e).slice(0, 80)}): esta vez no miro la prioridad.`);
    hayPrioridad.v = false;
  }
  return hayPrioridad.v;
}
/**
 * La clave del repo de un pedido ya leído (`{ platform, org, project?, repo }`), o null. La capa de plataforma arma el
 * repo con sus claves y sin `platform`: la plataforma es la del conector que atiende sus pedidos, el mismo que eligió la
 * consulta.
 */
function origenDe(repo) {
  if (!repo || !hayPrioridad()) return null;
  try {
    if (typeof repo !== 'object' || repo.platform) {
      const clave = wp912().originOf(repo);
      if (!clave) console.error('[pr-uno-por-repo] no reconozco el repo del pedido: esta vez no miro la prioridad.');
      return clave;
    }
    const elegido = require('../lib/platform/platform.js').choose('change-request.list', { env: process.env, repo });
    const { CONNECTORS } = require('../lib/team-repos.js');
    const platform = elegido.ok ? Object.keys(CONNECTORS).find((k) => CONNECTORS[k] === elegido.value.connector) : null;
    const clave = platform ? wp912().originOf({ ...repo, platform }) : null;
    if (!clave) console.error(`[pr-uno-por-repo] ${platform ? 'no reconozco el repo del pedido' : 'no sé de qué plataforma es el repo del pedido'}: esta vez no miro la prioridad.`);
    return clave;
  } catch (e) {
    console.error(`[pr-uno-por-repo] no pude armar la clave del repo para la prioridad (${String((e && e.message) || e).slice(0, 80)}): esta vez no la miro.`);
    return null;
  }
}

/** `organization` y `project` por defecto de la extensión de Azure DevOps (su archivo de config), o `{}`. */
function defaultsDeAz() {
  try {
    const p = require('path');
    const dir = process.env.AZURE_CONFIG_DIR || p.join(require('os').homedir(), '.azure');
    const out = {};
    let enDefaults = false;
    for (const l of fs.readFileSync(p.join(dir, 'azuredevops', 'config'), 'utf8').split(/\r?\n/)) {
      const sec = l.match(/^\s*\[([^\]]+)\]\s*$/);
      if (sec) { enDefaults = sec[1].trim() === 'defaults'; continue; }
      const kv = enDefaults && l.trim().match(/^(organization|project)\s*=(.*)$/);
      if (kv && kv[2].trim()) out[kv[1]] = kv[2].trim();
    }
    return out;
  } catch (e) {
    // sin archivo es lo normal (nadie configuró valores por defecto); otro error se dice
    if (e && e.code !== 'ENOENT') console.error(`[pr-uno-por-repo] no pude leer los valores por defecto de la extensión de Azure DevOps (${e.code || e.message}): uso sólo el comando y el origin de la carpeta.`);
    return {};
  }
}

/**
 * La clave del repo de un pedido de Azure leído del comando: de sus opciones, o del origin de la carpeta si no trae
 * ninguna. Lo que falla al armarla se dice y el pedido va sin prioridad.
 */
function origenDeAz(org, proyecto, repo, cwd) {
  try { return origenDeAzSinCuidar(org, proyecto, repo, cwd); } catch (e) {
    console.error(`[pr-uno-por-repo] no pude armar la clave del repo para la prioridad (${String((e && e.message) || e).slice(0, 80)}): esta vez no la miro.`);
    return null;
  }
}
function origenDeAzSinCuidar(org, proyecto, repo, cwd) {
  const WP = wp912();
  if (!WP || !hayPrioridad()) return null;
  let direccion = null;
  try {
    direccion = execFileSync('git', ['-C', cwd || process.cwd(), 'remote', 'get-url', 'origin'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim();
  } catch { /* sin origin, lo que diga el comando y los valores por defecto de az */ }
  if (!org && !proyecto && !repo) {
    // el pedido va al repo de la carpeta: sin origin, o con uno que no se reconoce, la prioridad no se mira y se dice
    const clave = direccion ? WP.originOf(direccion) : null;
    if (!clave) console.error(`[pr-uno-por-repo] no sé a qué repo va el pedido (${direccion ? 'el origin de la carpeta no se reconoce' : 'la carpeta no tiene origin'}): esta vez no miro la prioridad.`);
    return clave;
  }
  // lo que el comando no dice sale de los valores por defecto de la extensión (como los resuelve ella) y, si no, del origin de la
  // carpeta: es la forma más común, con la organización por defecto y el proyecto en cada comando
  const def = defaultsDeAz();
  const carpeta = direccion ? require('../lib/harness-repo.js').identidadAzure(direccion) : null;
  const [orgC, proyC, repoC] = carpeta ? [carpeta.org, carpeta.proyecto, carpeta.repo] : [];
  const url = org || def.organization;
  const m = url ? (String(url).match(/^https:\/\/dev\.azure\.com\/([^/]+)\/?$/i) || String(url).match(/^https:\/\/([^./]+)\.visualstudio\.com\/?$/i)) : null;
  if (url && !m) {
    // el valor no se repite: puede traer usuario y clave adentro
    console.error('[pr-uno-por-repo] la organización del pedido no es una dirección de Azure DevOps que reconozca: esta vez no miro la prioridad.');
    return null;
  }
  const o = m ? m[1] : orgC;
  const pr = proyecto || def.project || proyC;
  const r = repo || repoC;
  const clave = o && pr && r ? WP.originOf({ platform: 'azure', org: o, project: pr, repo: r }) : null;
  // sin clave la prioridad no se mira: se dice, para que no pase por «no hay prioridad en este repo»
  // con las tres partes leídas y sin clave, el repo no se reconoce: el aviso no culpa a una parte que sí se leyó
  const faltan = [!o && 'organización', !pr && 'proyecto', !r && 'repo'].filter(Boolean);
  if (!clave) console.error(`[pr-uno-por-repo] ${faltan.length ? `no sé a qué repo de Azure va el pedido (${faltan.join(', ')} sin leer)` : 'no reconozco el repo del pedido'}: esta vez no miro la prioridad.`);
  return clave;
}

/** `dueño/nombre` de GitHub del origin de una carpeta, o null. */
function repoDeLaCarpeta(dir) {
  try {
    const url = execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim();
    const m = url.match(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
    return m ? `${m[1]}/${m[2]}` : null;
  } catch { return null; }
}

async function revisarGitHub(pedidos) {
  const platform = require('../lib/platform/platform.js');
  let noPudeMirar = false;
  const bloqueos = [];
  for (const p of pedidos) {
    if (!p.repo) {
      console.error(`[pr-uno-por-repo] no sé a qué repo va el pedido de ${p.donde}: no bloqueo, pero NO verifiqué que no haya otro construyendo.`);
      noPudeMirar = true;
      continue;
    }
    if (p.repo.platform === 'azure') {
      // un pedido de Azure abierto por la capa se mira como un `az repos pr create`: la lista de la capa no dice si la
      // validación de un pedido de Azure está corriendo, y las políticas del pedido sí
      const nombre = (x) => typeof x === 'string' && x.trim() && !x.startsWith('-');
      if (!(typeof p.repo.org === 'string' && /^[\w.-]+$/.test(p.repo.org) && !p.repo.org.startsWith('-') && nombre(p.repo.project) && nombre(p.repo.repo))) {
        console.error(`[pr-uno-por-repo] el repo de Azure de ${p.donde} no trae org, proyecto y repo legibles: no bloqueo, pero NO verifiqué.`);
        noPudeMirar = true;
        continue;
      }
      const org = `https://dev.azure.com/${p.repo.org}`;
      let abiertos;
      try {
        abiertos = consultarAz(['repos', 'pr', 'list', '--status', 'active', '-o', 'json', '--org', org, '--project', p.repo.project, '--repository', p.repo.repo]);
      } catch (e) {
        console.error(`[pr-uno-por-repo] no pude consultar los pull requests de ${p.donde} (${String((e && e.message) || e).slice(0, 80)}). No bloqueo, pero NO verifiqué.`);
        noPudeMirar = true;
        const pr = prioridadDelRepo(origenDe(p.repo), false);
        if (pr.espera) bloqueos.push({ donde: p.donde, enCurso: [], espera: pr.espera });
        continue;
      }
      const { enCurso, sinMirar } = revisar(abiertos, org, p.rama);
      if (sinMirar) noPudeMirar = true;
      const pr = prioridadDelRepo(origenDe(p.repo), enCurso.length > 0);
      if (enCurso.length || pr.espera) bloqueos.push({ donde: p.donde, enCurso, ...pr });
      continue;
    }
    const hasta = Date.now() + quedaMs();
    const r = await platform.run('change-request.list', { deadlineMs: hasta }, { env: process.env, repo: p.repo, deadlineMs: hasta });
    if (!r.ok) {
      console.error(`[pr-uno-por-repo] no pude consultar los pedidos de ${p.donde} (${String(r.detail).slice(0, 80)}). No bloqueo, pero NO verifiqué.`);
      noPudeMirar = true;
      const pr = prioridadDelRepo(origenDe(p.repo), false);
      if (pr.espera) bloqueos.push({ donde: p.donde, enCurso: [], espera: pr.espera });
      continue;
    }
    const otros = r.value.filter((x) => !p.rama || x.sourceBranch !== p.rama);
    const sinVer = otros.filter((o) => o.ciRunning === null);
    for (const x of sinVer) {
      console.error(`[pr-uno-por-repo] no pude ver los controles del PR ${x.number} de ${p.donde}: no sé si construye, no lo cuento.`);
      noPudeMirar = true;
    }
    const enCurso = otros.filter((x) => x.ciRunning === true).map((x) => ({ pullRequestId: x.number, title: x.title, sourceRefName: `refs/heads/${x.sourceBranch}` }));
    const pr = prioridadDelRepo(origenDe(p.repo), enCurso.length > 0);
    if (enCurso.length || pr.espera) bloqueos.push({ donde: p.donde, enCurso, ...pr });
  }
  if (bloqueos.length) bloquear(bloqueos);
  if (!noPudeMirar) constancia.anotar({ freno: 'pr-uno-por-repo', regla: 'pr-duplicado', veredicto: 'paso', cmd, sesion });
  return 0;
}

function revisarAzure() {
if (!az.pareceAzPr(cmd)) { borrarMisEsperas(); process.exit(0); }
// 🔴 TODOS los `pr create` de la cadena, no el primero: con
// `az … create -r R1 … && az … create -r R2 …` sólo se miraría R1. Es el patrón que ya usa
// pr-auto-complete-guard.js.
// el mismo tramo puede salir del comando escrito y de la lectura: se mira una vez
const creates = [];
{ const vistos = new Set(); for (const seg of ordenes.flatMap((o) => az.segmentos(o.texto))) { const k = JSON.stringify(seg); if (!vistos.has(k) && az.verboDePr(seg) === 'create') { vistos.add(k); creates.push(seg); } } }
if (!creates.length) { borrarMisEsperas(); process.exit(0); }
let evCwd = ''; try { evCwd = String(nativeEvent(JSON.parse(payload || '{}')).cwd || ''); } catch { /* sin cwd */ }

// 🔴 Sin org/proyecto/repo en el comando NO se renuncia a preguntar: más de la mitad
// de los `az repos pr create` reales del equipo van sin `--org`,
// porque el CLAUDE.md recomienda `az devops configure --defaults` — y `az` resuelve por esos
// defaults y por el remote del cwd exactamente igual para el `list` que para el `create`. Se le
// pasan las MISMAS banderas que trae el comando, y que `az` resuelva lo que falta.
let noPudeMirar = false;   // ¿alguna consulta falló? («no miré» ≠ «está bien»)
const bloqueos = [];
for (const segCreate of creates) {
  const org = az.flagDe(segCreate, 'org') || az.flagDe(segCreate, 'organization');
  const proyecto = az.flagDe(segCreate, 'project', 'p');
  const repo = az.flagDe(segCreate, 'repository', 'r');
  const rama = az.flagDe(segCreate, 'source-branch', 's');
  const donde = [proyecto, repo].filter(Boolean).join('/') || '(org/proyecto/repo por defaults de az)';
  const args = ['repos', 'pr', 'list', '--status', 'active', '-o', 'json'];
  if (org) args.push('--org', org);
  if (proyecto) args.push('--project', proyecto);
  if (repo) args.push('--repository', repo);

  let abiertos;
  try {
    abiertos = consultarAz(args, evCwd || process.cwd());
  } catch (e) {
    // No pudo preguntar: NO bloquea, pero lo dice — "no miré" no puede parecer "está bien".
    console.error(`[pr-uno-por-repo] no pude consultar los pull requests de ${donde} (${(e.message || '').slice(0, 80)}). No bloqueo, pero NO verifiqué que no haya otro abierto.`);
    noPudeMirar = true;
    // las esperas con prioridad son archivos locales: se miran igual
    const pr = prioridadDelRepo(origenDeAz(org, proyecto, repo, evCwd), false);
    if (pr.espera) bloqueos.push({ donde, enCurso: [], espera: pr.espera });
    continue;
  }
  const { enCurso, sinMirar } = revisar(abiertos, org, rama, evCwd || process.cwd());
  if (sinMirar) noPudeMirar = true;
  // la espera con prioridad, con la clave del repo; sin reconocerla, el pedido va sin prioridad
  const pr = prioridadDelRepo(origenDeAz(org, proyecto, repo, evCwd), enCurso.length > 0);
  if (enCurso.length || pr.espera) bloqueos.push({ donde, enCurso, ...pr });
}
if (!bloqueos.length) {
  borrarMisEsperas();
  // Creaba un pull request y no había otro abierto: `paso`.
  // 🔴 Pero si NO se pudo preguntar, eso no es «verifiqué y está bien»: es «no miré», y anotarlo
  //    como paso mezcla las dos cosas. Sin decisión, no hay línea.
  if (!noPudeMirar) constancia.anotar({ freno: 'pr-uno-por-repo', regla: 'pr-duplicado', veredicto: 'paso', cmd, sesion });
  process.exit(0);
}
bloquear(bloqueos);
}

/** De los pedidos abiertos de otra rama: `{ enCurso, sinMirar }`, los que construyen y si alguno quedó sin mirar. */
function revisar(abiertos, org, rama, cwd) {

// Uno de la MISMA rama es este mismo pull request re-creado: no es el caso que este freno cuida.
const otros = (abiertos || []).filter((p) => !rama || p.sourceRefName !== `refs/heads/${rama}`);
if (!otros.length) return { enCurso: [], sinMirar: false };

// 🔴 LO QUE MOLESTA NO SON DOS PULL REQUESTS: SON DOS CORRIDAS A LA VEZ. Bloquear ante
// CUALQUIER pull request abierto en el repo le impediría a dos personas trabajar en cosas
// distintas del mismo repositorio, que es lo normal en un equipo. Un freno que estorba el trabajo
// legítimo se apaga, y con él se pierde el caso que sí importa.
//
// Lo que llena la cola de Azure es que el MISMO pipeline corra dos veces en paralelo. Si el pull
// request que ya está abierto tiene su construcción terminada, abrir otro no le molesta a nadie.
// Entonces: se bloquea sólo si alguno de los abiertos tiene una construcción EN CURSO.
const enCurso = [];
const sinTiempo = [];
let sinMirar = false;
for (const pr of otros) {
  let ev;
  try {
    // sin organización en el comando, `az` la resuelve igual que para la lista: por sus valores por defecto o la carpeta
    ev = consultarAz(['repos', 'pr', 'policy', 'list', ...(org ? ['--org', org] : []), '--id', String(pr.pullRequestId), '-o', 'json'], cwd);
  } catch (e) {
    sinMirar = true;
    // la que se cortó al acabarse el tiempo tampoco se alcanzó a mirar
    if (e.sinTiempo || quedaMs() <= 0) { sinTiempo.push(pr.pullRequestId); continue; }
    // No pudo mirar ESTE: no se cuenta como en curso, y se dice. Falla hacia dejar trabajar.
    console.error(`[pr-uno-por-repo] no pude ver el estado del PR ${pr.pullRequestId}: no lo cuento.`);
    continue;
  }
  const corriendo = (ev || []).some((x) => {
    const tipo = ((x.configuration || {}).type || {}).displayName || '';
    return /build/i.test(tipo) && ['queued', 'running'].includes(String(x.status || '').toLowerCase());
  });
  if (corriendo) enCurso.push(pr);
}
if (sinTiempo.length) {
  const nombrados = sinTiempo.slice(0, 20).join(', ') + (sinTiempo.length > 20 ? ` y ${sinTiempo.length - 20} más` : '');
  console.error(`[pr-uno-por-repo] no alcancé a mirar ${sinTiempo.length} de ${otros.length} pedidos abiertos (PR ${nombrados}): la plataforma está lenta y se acabó el tiempo. No bloqueo por ellos, pero NO verifiqué si construyen.`);
}
return { enCurso, sinMirar };
}

function bloquear(bloqueos) {
// El perfil por modelo (lib/control-profile.js): si el dueño relajó este control para el perfil del modelo de esta
// sesión, no frena y lo anota como `paso-por-perfil`, para que la tabla de controles lo siga contando. Sin relajación,
// sin modelo o con cualquier duda, frena como siempre.
let perfil;
try { perfil = require(require('path').join(__dirname, '..', 'lib', 'control-profile.js')).decide({ control: 'pr-uno-por-repo', sessionId: sesion }); } catch { perfil = { on: true }; }
if (perfil.aviso) console.error(`[pr-uno-por-repo] ${perfil.aviso}`);
if (!perfil.on) {
  console.error(`[pr-uno-por-repo] no freno: ${perfil.motivo}.`);
  borrarMisEsperas();
  constancia.anotar({ freno: 'pr-uno-por-repo', regla: 'pr-duplicado', veredicto: 'paso-por-perfil', cmd, sesion });
  process.exit(0);
}
// una construcción en curso, la espera de una tarea con prioridad, o las dos; y la línea de la prioridad
// propia cuando frena una construcción
const hora = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const cabeceras = bloqueos.map(({ donde, enCurso, espera, linea }) => [
  enCurso.length ? `🔴 ${donde} YA TIENE ${enCurso.length} pull request CONSTRUYENDO:\n\n` +
    enCurso.map((p) => `  · PR ${p.pullRequestId} — ${p.title} (rama ${String(p.sourceRefName || '').replace('refs/heads/', '')})`).join('\n') : null,
  espera ? `🔴 ${donde}: una tarea con prioridad espera para abrir su pedido en este repo: ${espera.nombre}, desde ${hora(espera.desde)}.\nCómo seguir: esperá a que esa sesión abra el suyo y repetí el tuyo (su espera vence sola a la hora).` : null,
  linea ? `⭐ ${linea}.` : null,
].filter(Boolean).join('\n\n')).join('\n\n');
const construyendo = bloqueos.some((b) => b.enCurso.length);
console.error(`${cabeceras}
${construyendo ? `
Abrir otro AHORA encola una segunda ejecución del mismo pipeline en paralelo, y así se llena la cola
de Azure — pasó cuatro veces el 2026-09-03. Dos salidas:

  1. Esperá a que esa construcción termine (suele ser cuestión de minutos) y abrí el tuyo.
  2. Si tu cambio va junto con el que ya está, sumáselo: commit en su rama y push.

Este freno NO te impide tener dos pull requests abiertos en el mismo repo — eso es normal y no
molesta a nadie. Sólo evita disparar dos construcciones del mismo pipeline al mismo tiempo.
` : ''}
${encendidoPorLaOrganizacion
    ? `Este freno está encendido para toda la organización (perfil del equipo, switches.pr_one_per_repo) por una
tanda de cambios en varios repos. Para apagarlo en esta máquina, poné TYCON_PR_ONE_PER_REPO=0 en su entorno
ANTES de abrir la sesión: pegada al comando no sirve, porque el freno lee el entorno de la sesión.`
    : `Este freno está encendido porque esta máquina tiene TYCON_PR_ONE_PER_REPO=1 para una tanda de cambios en
varios repos. Para apagarlo, sacá esa variable del entorno (o ponela en 0) ANTES de abrir la sesión: pegada al
comando no sirve, porque el freno lee el entorno de la sesión.`}`);
constancia.anotar({ freno: 'pr-uno-por-repo', regla: 'pr-duplicado', veredicto: 'bloqueo', cmd, sesion });
process.exit(2);
}
