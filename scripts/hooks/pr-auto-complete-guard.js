#!/usr/bin/env node
/**
 * pr-auto-complete-guard.js — freno: un pull request a main, armado a mano y sin auto-complete, no sale.
 *
 * 🔴 POR QUÉ EXISTE. Un agente con un fix listo, en un repo que declara `merge.mode: pr` y con el skill
 * `tycon-merge-to-main` que sabe crear el pull request como corresponde, puede abrir el PR con
 * `az repos pr create` suelto: sin `--auto-complete true` (el PR
 * queda abierto para siempre, nadie lo completa) y sin `--squash false` (con squash los commits
 * desaparecen de main y las notas de versión, que listan los commits desde la versión publicada,
 * colapsan a una línea). El skill hace lo correcto; lo que hace falta es algo que OBLIGUE a pasar por él,
 * porque una regla escrita («usá el skill») no alcanza.
 *
 * QUÉ MIRA. Al CREAR, sólo los pull requests **a main/master**: el skill es el camino de esa rama,
 * y frenar un `feature → dev` con el consejo de usarlo sería un consejo equivocado — un freno que
 * estorba el trabajo legítimo se apaga, y con él el caso que sí importa.
 * Al ACTUALIZAR no se puede acotar igual: `az repos pr update` identifica el PR por número y **no
 * dice a qué rama apunta**, así que se mira siempre (decisión fail-closed, con el escape a mano).
 * Por eso el mensaje del update no afirma "a main" — decirlo sería falso.
 *
 * QUÉ HACE. Para cada `az repos pr create` del comando —cada uno con SUS banderas, aunque vengan
 * varios encadenados— exige `--auto-complete true` y `--squash false` explícitos (sin el segundo la
 * estrategia la decide la política de la rama), y `--delete-source-branch` explícito: `true` desde una rama efímera
 * que se vea en `--source-branch`, o `false` sólo desde una de larga vida (sin borrarla, la rama queda viva después
 * del merge; con `true` desde `dev`, la plataforma la borraría; la lista es la de §9b.4 del paso de merge). Cierra
 * además las otras dos puertas al mismo resultado: un `az repos pr update` que APAGUE el auto-complete o PRENDA el
 * squash, y el que PUBLIQUE un borrador (`--draft false`) sin llevar las tres banderas. El `update` no dice la rama de
 * origen: cuando trae `--delete-source-branch`, el freno se la pregunta a la plataforma del repo
 * (scripts/lib/pr-source-branch.js, con tope de tiempo) y juzga como al crear: `true` desde una rama efímera, `false`
 * desde una de larga vida. Si no la pudo leer, `true` frena y `false` pasa. Un `update` común sin la bandera no se
 * juzga por ella: az conserva la que el pedido ya tenía. Lo que no puede leer (un valor que arma la terminal, un
 * comodín, un `@archivo`) es una falta. Fuera de esa pregunta mira sólo el texto del comando, con el lector de
 * el lector de `az` de su conector (`faltasDe`).
 *
 * EL REPO QUE ENTRA SÓLO CON EL SÍ DEL DUEÑO. El de mantenimiento del perfil instalado (`maintainers` de
 * team-repos.json), o uno que declara `merge.owner_approval: true` en su `.tycon/advisors.yaml`. Ahí no se crea un pedido
 * con `--auto-complete`: sin revisores obligatorios se completaría solo apenas pasan sus controles, sin el voto del dueño.
 * El freno frena ese create —borrador o no, a cualquier rama, también con el prefijo— y ofrece una sola salida: crearlo
 * en borrador y publicarlo con las banderas de cierre después del sí. El repo sale de `--repository` (con `--project` y la
 * organización si vienen escritos) o, sin él, del origin de la carpeta del comando.
 *
 * QUÉ NO HACE. Un borrador recién creado no se toca (no se completa solo por definición) y lo dice.
 * `--help`, listar, mostrar y abandonar tampoco. Salida para el caso puntual —incluido el legítimo
 * de apagar el auto-complete para retener una entrega—: `TYCON_PR_BY_HAND=1` como prefijo PEGADO al
 * comando, nunca desde el entorno (exportarla en el rc la volvería permanente y silenciosa); deja
 * constancia en stderr y en el mismo `bypass.log` que ya usa el freno de tests. La decide la persona: los carteles no la
 * nombran, la explica la guía (guides/safety-guard.md §«Los salteos de los otros frenos»).
 *
 * Salida: exit 2 bloquea (el comando no corre) · exit 0 deja pasar.
 * Apagar del todo: TYCON_PR_AUTO_COMPLETE_GUARD=0 (la variable tuvo un nombre en castellano, que sigue
 * valiendo hasta el retiro del mapa de renombres).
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
// su tope (20 s, TYCON_PR_AUTO_COMPLETE_TIMEOUT_S, de 1 a 50), el comando no corre. Sin el reloj, la herramienta lo
// cortaría a los 600 s y el pedido se armaría. Si la biblioteca del reloj no carga, decide como antes, sin reloj.
if (require.main === module && require('worker_threads').isMainThread) {
  let reloj = null;
  try { reloj = require('../../skills/tycon-pipeline/scripts/lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_PR_AUTO_COMPLETE_TIMEOUT_S),
      nombre: 'pr-auto-complete-guard', que: 'el freno de auto-completar', siCae: 'pasa' });
    return;
  }
}
const fs = require('fs');
const os = require('os');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: los
// laboratorios copian carpetas sueltas de scripts/ sin scripts/setup/; ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
// el lector de `az` lo trae su conector, pedido por el programa; si falta o no carga, se dice después de leer la
// entrada y frena (abajo)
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
const constanciaFreno = require('../lib/guard-record.js');
// La regla de rutas del pipeline, si está: sin ella el evento queda como viene, como antes de usarla. Sólo la pieza
// que falta lleva a eso; si no carga por otra cosa, el freno lo dice como con una entrada ilegible.
function nativeEvent(evento) {
  let formas = null;
  try { formas = require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js'); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
  }
  return formas ? formas.nativeEvent(evento) : evento;
}

const TAG = '[pr-sin-auto-complete]';

// 🔴 SE LEE LA ENTRADA ANTES DE DECIDIR NADA, incluso para apagarse (misma lección que
// pr-one-per-repo-guard.js: salir sin drenar stdin rompe la tubería de quien escribe).
let payload;
try { payload = fs.readFileSync(0, 'utf8'); } catch { process.exit(0); }
if (require('../lib/legacy-names.js').readEnv('TYCON_PR_AUTO_COMPLETE_GUARD', { where: 'scripts/hooks/pr-auto-complete-guard.js' }) === '0') process.exit(0);

let cmd = '';
let carpeta = process.cwd();   // donde corre el comando: el repo cuya plataforma sabe la rama del pedido
let sesion; // la del evento, para la constancia; guard-record.js descarta una de otra forma
try {
  const evento = nativeEvent(JSON.parse(payload || '{}'));
  cmd = (evento.tool_input || {}).command || '';
  if (typeof evento.cwd === 'string' && evento.cwd) carpeta = evento.cwd;
  sesion = evento.session_id;
} catch {
  // No pudo leer: no frena —un freno que rompe la sesión por un bug propio se apaga— pero lo dice.
  console.error(`${TAG} no pude leer la entrada del hook: no freno, pero tampoco miré.`);
  process.exit(0);
}
// Sin el lector no se sabe qué hace el comando: si nombra a `az` o a `gh`, frena con el motivo; si no, no es asunto de
// este freno
if (sinLector) {
  if (puedeSerUnPedido(cmd)) {
    console.error(`${TAG} 🔒 no pude leer el comando: ${sinLector}. Lo que no pude leer no está aprobado: revisá la instalación del arnés (el conector del lector) y repetí.`);
    process.exit(2);
  }
  process.exit(0);
}
// Azure DevOps: crear o actualizar un pedido. GitHub: un `gh pr merge` que aplasta, reordena o saca la entrada
// automática (el pedido de GitHub entra con un commit de merge, como el de Azure).
const esAz = typeof cmd === 'string' && az.pareceAzPr(cmd);
const esGh = typeof cmd === 'string' && /\bgh\b/.test(cmd);
if (!esAz && !esGh) process.exit(0);

// Las opciones de `gh pr merge` que rompen la regla, y las que llevan un valor (lo que sigue es su valor, no una opción).
const GH_ROMPE = new Map([['--squash', 'aplasta los commits'], ['--rebase', 'reordena los commits'], ['--disable-auto', 'saca la entrada automática']]);
const GH_CORTAS = new Map([['s', '--squash'], ['r', '--rebase']]);
const GH_CON_VALOR = new Set(['--subject', '--body', '--body-file', '--author-email', '--match-head-commit', '--repo']);
const GH_CORTAS_CON_VALOR = new Set(['t', 'b', 'F', 'A', 'R']);
// programas que sólo escriben su texto: un `gh` entre sus argumentos no corre
const SOLO_ESCRIBEN = new Set(['echo', 'printf']);
const esGhBin = (t) => path.basename(String(t).replace(/\\/g, '/')).replace(/\.(exe|cmd)$/i, '') === 'gh';
const faltaGh = (larga) => `${larga} ${GH_ROMPE.get(larga)}: el pedido entra con un commit de merge (\`--merge\`), o solo con su entrada automática`;

/**
 * Las faltas de los `gh pr merge` de un tramo: [] si no hay o si están bien armados. Como `verboDePr` del lado de Azure
 * DevOps, el `gh` se busca en cualquier lugar del tramo (detrás de `sudo`, `time`, `nohup`, `env`, `xargs`…), salvo
 * que el programa sólo escriba texto (`echo`). Las opciones se leen como las recibe `gh`: sin comillas, con las cortas
 * juntas desarmadas (`-sd` es `-s -d`) y salteando el valor de las que llevan uno.
 */
function faltasGh(seg) {
  const programa = seg.find((f) => !(f.esBandera && /^[A-Za-z_][A-Za-z0-9_]*=/.test(f.texto)));
  if (programa && SOLO_ESCRIBEN.has(programa.texto)) return [];
  const faltas = [];
  for (let i = 0; i < seg.length; i++) {
    if (!esGhBin(seg[i].texto)) continue;
    // las dos primeras palabras que no son opciones (después de `-R dueño/repo`, si viene antes)
    const palabras = [];
    let j = i + 1;
    for (; j < seg.length && palabras.length < 2; j++) {
      const t = seg[j].texto;
      if (t === '-R' || t === '--repo') { j++; continue; }
      if (t.startsWith('-')) continue;
      palabras.push(t);
    }
    if (palabras.join(' ') !== 'pr merge') continue;
    let elegido = false;   // el primer argumento suelto es el pedido (`$N` vale); otra expansión puede ser una opción
    for (let k = j; k < seg.length; k++) {
      const f = seg[k];
      const t = String(f.texto);
      if (f.expande) {
        if (!elegido && !t.startsWith('-')) { elegido = true; continue; }
        faltas.push(`\`${t}\` lo reemplaza la terminal antes de correr: no puedo leer qué opción llega — y lo que no pude mirar no está aprobado`);
        continue;
      }
      if (t.startsWith('--')) {
        const [nombre, valor] = t.split(/=(.*)/s);
        if (GH_ROMPE.has(nombre) && !(valor !== undefined && /^false$/i.test(valor))) faltas.push(faltaGh(nombre));
        else if (GH_CON_VALOR.has(nombre) && valor === undefined) k++;
        continue;
      }
      if (/^-[A-Za-z]/.test(t)) {
        // un grupo de cortas: cada letra es una opción; la que lleva valor se queda con el resto (o con la ficha siguiente)
        for (let c = 1; c < t.length; c++) {
          if (GH_CORTAS.has(t[c])) faltas.push(faltaGh(GH_CORTAS.get(t[c])));
          else if (GH_CORTAS_CON_VALOR.has(t[c])) { if (c === t.length - 1) k++; break; }
        }
        continue;
      }
      elegido = true;
    }
  }
  return faltas;
}

/** ¿El comando corre un `gh pr merge` que no se puede leer (adentro de otro intérprete, o el programa en una variable)? */
function ghMergeIlegible(comando) {
  if (!/\bmerge\b/.test(comando)) return null;
  let lista;
  try { lista = require('../lib/command-readers.js').lectorDe('gh').comandosGh(comando, 0, {}); } catch (e) {
    return `no pude leer el comando (${String((e && e.message) || e).slice(0, 60)})`;
  }
  const oculto = lista.find((c) => !c.grupo && c.ilegible.length);
  return oculto && /\bgh\b[\s\S]*\bpr\b[\s\S]*\bmerge\b/.test(comando.replace(/["'\\]/g, '')) ? oculto.ilegible[0] : null;
}

function constancia(tipo, texto, comando) {
  console.error(`${TAG} ${texto}`);
  try {
    const dir = path.join(stateDirOf(os.homedir()));
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'bypass.log'),
      JSON.stringify({ ts: new Date().toISOString(), type: tipo, command: String(comando).slice(0, 500) }) + '\n');
  } catch { /* la constancia en stderr ya salió */ }
}

// El número de un pedido vale en una organización: la rama se pregunta en la del repo de la carpeta, y sólo sirve si az va
// a esa misma. Se pregunta sólo en el caso simple: el comando entero es un único `az …` que empieza por `az` (sin cambiar
// de carpeta, sin variables delante, sin otra línea ni agrupación), con a lo sumo una organización escrita y la detección
// prendida. Cualquier otra forma puede llevar az a otro repo u otra organización: no se pregunta. Una organización
// escrita se compara después con la del remoto (`orgDelComando`).
// Lo que está entre comillas simples es texto, y entre dobles también, salvo una sustitución (`$(…)` o comillas
// invertidas), que el shell corre igual. Un título `fix(x): …` o un `--query '{…}'` no llevan el comando a otro lado.
function sinTextoEntreComillas(s) {
  let out = '';
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q === "'") { if (c === "'") q = null; continue; }
    // `$'…'`: adentro, la barra escapa el carácter que sigue (también una comilla simple)
    if (q === "$'") { if (c === '\\') { i++; continue; } if (c === "'") q = null; continue; }
    if (q === '"') {
      if (c === '\\') { i++; continue; }
      if (c === '"') { q = null; continue; }
      if (c === '`') out += '`';
      else if (c === '$' && s[i + 1] === '(') { out += '$('; i++; }
      continue;
    }
    if (c === '\\') { out += c + (s[i + 1] || ''); i++; continue; }
    if (c === '$' && s[i + 1] === "'") { q = "$'"; i++; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    out += c;
  }
  return out;
}
// un único comando, sin sustituciones ni subcapas: lo que se lee es lo que corre
const comandoUnico = () => az.segmentos(cmd).length === 1 && !/[\n{}()`]|\$\(/.test(sinTextoEntreComillas(cmd));
function fueraDelRepo(seg) {
  // la firma del dueño puede ir pegada adelante: el comando sigue siendo el mismo az
  if (!comandoUnico() || !new RegExp(`^\\s*(?:${ESCAPE_PUBLICAR_PRIVADO}=[A-Za-z0-9]*\\s+)?az\\s`).test(cmd)) {
    return 'el comando no es un único az: puede correr en otra carpeta o con otra organización';
  }
  const detect = az.valorDe(seg, 'detect');
  if (detect && (!detect.literal || !az.esCierto(detect.texto))) return 'con --detect apagado az toma la organización por defecto, que puede ser otra';
  return problemaDeLaOrg(seg);
}
/**
 * Lo que impide leer la organización escrita del comando, o null. `--org` es una abreviatura de `--organization`: cada
 * lectura da la última de las dos, como az. Si nombran dos distintas no se sabe cuál toma; la misma escrita de dos
 * formas (`https://dev.azure.com/x` y `https://x.visualstudio.com`) es una sola.
 */
function problemaDeLaOrg(seg) {
  const org = az.valorDe(seg, 'org');
  const organization = az.valorDe(seg, 'organization');
  if ((org && !org.literal) || (organization && !organization.literal)) return 'la organización del comando no se puede leer';
  const nombre = (x) => az.orgName(x.texto) || x.texto;
  if (org && organization && nombre(org) !== nombre(organization)) return 'el comando nombra dos organizaciones';
  return null;
}
/**
 * La organización que nombra el comando (`--org`/`--organization` escrita), o null si no nombra ninguna. Si el lector de
 * `az` la lee, su nombre (las dos direcciones de Azure son la misma organización); si no, como está escrita, y quien la
 * pregunta contesta que no la sabe leer.
 */
function orgDelComando(seg) {
  const org = az.valorDe(seg, 'org') || az.valorDe(seg, 'organization');
  return org && org.literal ? (az.orgName(org.texto) || org.texto) : null;
}

// ── El repo que entra sólo con el sí del dueño ──
// Es el de mantenimiento que declara el perfil instalado (`maintainers` del team-repos.json del arnés que corre este
// freno, nunca el del repo del pedido: la rama no elige sus reglas), o uno cuyo `.tycon/advisors.yaml` declara
// `merge.owner_approval: true`. Ahí un pedido con `--auto-complete true` se completa solo apenas pasan sus controles,
// sin el voto del dueño: se crea en borrador y se publica con las banderas de cierre después del sí.
const ARNES = path.join(__dirname, '..', '..');
const minuscula = (v) => { const s = String(v == null ? '' : v); try { return decodeURIComponent(s).toLowerCase(); } catch { return s.toLowerCase(); } };
/** El repo de mantenimiento del perfil instalado (`{ org, project, repo }` de Azure), o null. */
function repoDeMantenimiento() {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(ARNES, 'team-repos.json'), 'utf8')).maintainers;
    return m && m.platform === 'azure' && m.repo ? m : null;
  } catch { return null; }
}
/** `{ org, project, repo }` del repo de Azure DevOps de una dirección de remoto (la lee harness-repo.js), o null. */
function repoAzureDe(url) {
  const id = require(path.join(__dirname, '..', 'lib', 'harness-repo.js')).identidadAzure(url);
  return id ? { org: id.org, project: id.proyecto, repo: id.repo } : null;
}
/** ¿Los dos nombran el mismo repo? Lo que uno de los dos no dice no se compara. */
function mismoRepo(a, b) {
  if (!a || !b || minuscula(a.repo) !== minuscula(b.repo)) return false;
  if (a.project && b.project && minuscula(a.project) !== minuscula(b.project)) return false;
  return !(a.org && b.org && minuscula(a.org) !== minuscula(b.org));
}
let remotoLeido;   // el origin de la carpeta del evento, leído una vez
function repoDeLaCarpeta() {
  if (remotoLeido === undefined) {
    const r = require('child_process').spawnSync('git', ['-C', carpeta, 'remote', 'get-url', 'origin'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
    remotoLeido = r.status === 0 ? repoAzureDe(r.stdout) : null;
  }
  return remotoLeido;
}
/** ¿El repo de la carpeta declara `merge.owner_approval: true` en su `.tycon/advisors.yaml`? */
function marcadoPorElRepo(dir) {
  let d = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(d, '.git'))) {
      let texto;
      try { texto = fs.readFileSync(path.join(d, '.tycon', 'advisors.yaml'), 'utf8'); } catch { return false; }
      let enMerge = false;
      for (const linea of texto.split(/\r?\n/)) {
        if (/^merge:\s*(#.*)?$/.test(linea)) { enMerge = true; continue; }
        if (/^\S/.test(linea)) enMerge = false;
        if (enMerge && /^\s+owner_approval:\s*["']?true["']?\s*(#.*)?$/i.test(linea)) return true;
      }
      return false;
    }
    const arriba = path.dirname(d);
    if (arriba === d) return false;
    d = arriba;
  }
  return false;
}
/** ¿El pedido de este tramo va a un repo que entra sólo con el sí del dueño? Un `--repository` ilegible no se juzga acá. */
function pideElSiDelDueno(seg) {
  const repo = az.valorDe(seg, 'repository', 'r');
  if (repo && !repo.literal) return false;
  const carpetaRepo = repoDeLaCarpeta();
  let destino = carpetaRepo;
  if (repo) {
    const proyecto = az.valorDe(seg, 'project', 'p');
    destino = { repo: repo.texto, project: proyecto && proyecto.literal ? proyecto.texto : null };
  }
  if (!destino) return false;
  if (mismoRepo(destino, repoDeMantenimiento())) return true;
  return mismoRepo(destino, carpetaRepo) && marcadoPorElRepo(carpeta);
}
const FALTA_DEL_DUENO = 'este repo entra sólo con el sí del dueño: con `--auto-complete` el pedido se completa solo apenas pasan sus controles, sin su voto. Se crea en borrador (`--draft true`) y sin `--auto-complete`';
// Publicar el borrador (o prenderle el auto-completar, o completarlo) es la otra puerta al mismo resultado: el pedido entra
// solo apenas pasan sus controles. Lo hace una persona, con su sí (T-1842: un pedido entró así, publicado por una sesión).
const FALTA_VOTAR_DEL_DUENO = 'este pedido es del repo que entra sólo con el sí del dueño: votarlo a favor es ese sí, y lo deja entrar apenas pasan sus controles. Lo vota el dueño, o la coordinadora con su firma.';
const FALTA_PUBLICAR_DEL_DUENO = 'este pedido es del repo que entra sólo con el sí del dueño: publicarlo (`--draft false`), prenderle `--auto-complete` o completarlo lo hace entrar solo apenas pasan sus controles, sin su voto. Lo publica una persona, con su sí';
/** ¿El repo (`{ org, project, repo }`) entra sólo con el sí del dueño? El de mantenimiento, o el de la carpeta si la marca. */
function esDelDueno(destino) {
  if (!destino) return false;
  if (mismoRepo(destino, repoDeMantenimiento())) return true;
  return mismoRepo(destino, repoDeLaCarpeta()) && marcadoPorElRepo(carpeta);
}
/**
 * ¿Este `update` puede hacer entrar el pedido? Lo saca de borrador (`--draft false`), le prende el auto-completar, lo
 * completa o saltea las políticas. Un valor que no se lee en una de esas banderas cuenta como que sí.
 */
// votar a favor (`approve`, `approve-with-suggestions`); un voto que no se lee puede serlo, y también uno con una palabra
// que se arma al correr (`--vote reject $MAS`: la variable puede traer otro `--vote approve` o otro `--id`)
function votaAFavor(seg) {
  if (seg.some((f) => /[$`]/.test(f.texto))) return true;
  const v = az.valorDe(seg, 'vote');
  return Boolean(v && (!v.literal || /^approve(-with-suggestions)?$/i.test(v.texto)));
}
function abreLaPuerta(seg) {
  const v = (n) => az.valorDe(seg, n);
  const d = v('draft');
  const ac = v('auto-complete');
  const st = v('status');
  const bp = v('bypass-policy');
  return Boolean((d && (!d.literal || az.esFalso(d.texto))) || (ac && (!ac.literal || az.esCierto(ac.texto)))
    || (st && !st.literal) || (bp && !bp.literal) || az.puedeCompletar(seg));
}
/**
 * La organización del comando cuando se lee como una sola, aunque el comando no sea un único az: con la organización
 * escrita, el número nombra un solo pedido. null si no nombra ninguna o no se lee.
 */
function orgUnicaEscrita(seg) {
  if (problemaDeLaOrg(seg)) return null;
  const o = orgDelComando(seg);
  return o && az.orgName(o) ? o : null;
}
/**
 * La organización a la que va un `update`, por su nombre, o null si no se sabe: la escrita si se lee como una sola; sin
 * ninguna escrita, la del repo de Azure de la carpeta, sólo con el comando simple (un único az, con la detección
 * prendida). Un comando sin organización desde otra carpeta usa la que az tiene por defecto, que no se ve.
 */
function orgDeLaPublicacion(seg, carpetaRepo) {
  if (az.valorDe(seg, 'org') || az.valorDe(seg, 'organization')) return orgUnicaEscrita(seg);
  return !fueraDelRepo(seg) && carpetaRepo && carpetaRepo.org ? String(carpetaRepo.org) : null;
}
/** El prefijo con el que el dueño firma publicar un pedido de su repo (signatures.js: `escape:TYCON_PRIVATE_PR_PUBLISH`). */
const ESCAPE_PUBLICAR_PRIVADO = 'TYCON_PRIVATE_PR_PUBLISH';
/** La falta de publicar un pedido que no se pudo leer, con el motivo de la lectura a la vista. */
const faltaPublicarSinLeer = (motivo) => `no pude leer de qué repo es este pedido (${motivo}), y puede ser del repo que entra sólo con el sí del dueño: publicarlo, prenderle \`--auto-complete\` o completarlo lo haría entrar solo, sin su voto. Para que lo lea: un único az, con el número escrito y la organización escrita (\`--org\` con la dirección de la organización). Si Azure no contestó, esperá y probá de nuevo`;

let huboEscape = false;   // ¿ya se anotó el escape de este comando?
// ¿este freno llegó a JUZGAR algún segmento? Un `--help`, un pull request que va a `dev` o un
// borrador son cosas que él mismo declara fuera de su alcance: anotarles un `paso` mete en su
// denominador comandos que nunca juzga.
let huboJuicio = false;
const problemas = [];
const problemasGh = [];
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
// El comando y cada orden que corre adentro (una sustitución, un `bash -c` o un `eval`, un shell por tubería o heredoc,
// un xargs, un find -exec, lo escrito a un archivo y corrido): el pedido de adentro se juzga igual que uno suelto. Las
// dice el lector común de comandos (`leerComando`, scripts/lib/shell-parse.js), como las arma `ordenesDeLaLectura`; las
// opciones de cada una las sigue leyendo el lector de su plataforma. El comando escrito se lee entero, como
// siempre. Sin la palabra de un pedido no se mira adentro; si el lector no carga, queda sólo el comando.
function ordenesDe(texto, cwd) {
  if (!/\b(create|update|merge|set-vote)\b/i.test(String(texto || ''))) return [texto];
  let lectura;
  const comoHoy = ordenesComoHoy(texto, cwd || process.cwd());
  // si el lector común se rompe, queda lo que lee el de hoy: el freno no afloja
  try { lectura = require('../lib/shell-parse.js').leerComando(texto, { cwd: cwd || process.cwd() }); } catch { return [...new Set([texto, ...comoHoy])]; }
  return [...new Set([texto, ...ordenesDeLaLectura(lectura).map((o) => o.texto), ...comoHoy])];
}
// el mismo tramo puede salir del comando escrito y de la lectura: se juzga una vez
const tramos = [];
{ const vistos = new Set(); for (const seg of ordenesDe(cmd, carpeta).flatMap((t) => az.segmentos(t))) { const k = JSON.stringify(seg); if (!vistos.has(k)) { vistos.add(k); tramos.push(seg); } } }
for (const seg of tramos) {
  if (az.pideAyuda(seg)) continue;

  if (esGh) {
    const ilegible = ghMergeIlegible(az.textoDe(seg));
    const faltas = ilegible
      ? [`el \`gh pr merge\` no se deja leer desde acá (${ilegible}): otro intérprete o una variable lo corre, así que no puedo leer sus banderas — y lo que no pude mirar no está aprobado`]
      : faltasGh(seg);
    if (faltas.length) {
      huboJuicio = true;
      if (az.tieneEscape(seg)) {
        constancia('PR_A_MANO', 'TYCON_PR_BY_HAND=1: dejo mergear el pedido a mano. Queda dicho.', az.textoDe(seg));
        huboEscape = true;
      } else problemasGh.push({ seg, faltas });
      continue;
    }
  }
  if (!esAz) continue;

  // Código adentro de una cadena que va a un intérprete: no se puede juzgar lo que se ejecuta.
  if (az.pasaCodigoAUnInterprete(seg)) {
    problemas.push({ seg, verbo: 'interprete', faltas: ['el comando viaja adentro de una cadena que ejecuta otro intérprete, así que no puedo leer sus banderas — y lo que no pude mirar no está aprobado'] });
    huboJuicio = true;
    continue;
  }

  // Un pedido que no se puede leer (el programa en una variable, una sustitución o el `{}` de find adentro): frena
  const ilegible = az.pedidoIlegible(seg);
  if (ilegible) {
    problemas.push({ seg, verbo: 'ilegible', faltas: [`${ilegible} — y lo que no pude mirar no está aprobado`] });
    huboJuicio = true;
    continue;
  }

  const verbo = az.verboDePr(seg);
  // votar a favor un pedido del repo que entra sólo con el sí del dueño es ese sí: se juzga como publicarlo (T-1865)
  const vota = verbo === 'set-vote' && votaAFavor(seg);
  if (verbo !== 'create' && verbo !== 'update' && !vota) continue;

  // En un repo que entra sólo con el sí del dueño, un create con `--auto-complete` (o con un valor que no se lee) frena
  // vaya a la rama que vaya, borrador o no, y el prefijo no lo cubre: el sí es del dueño, no de quien arma el pedido.
  const delDueno = verbo === 'create' && pideElSiDelDueno(seg);
  if (delDueno) {
    const ac = az.valorDe(seg, 'auto-complete');
    if (ac && (!ac.literal || !az.esFalso(ac.texto))) {
      huboJuicio = true;
      problemas.push({ seg, verbo, delDueno, faltas: [FALTA_DEL_DUENO] });
      continue;
    }
  }

  // La regla vive en `faltasDe` (el lector de `az` de su conector): la misma que lee la revisión nocturna de las ejecuciones.
  // Se juzga ANTES de mirar el prefijo: un prefijo puesto sobre un tramo que pasaría igual no es un salteo, y anotarlo
  // llenaba el registro de salteos que no eran.
  // La rama del pedido, sólo si juzgar el `update` la pide (`necesitaLaRama`): trae `--delete-source-branch` escrito,
  // o no la trae y puede completar el pedido.
  // Publicar un pedido (`abreLaPuerta`) pide además saber de qué repo es: uno del repo que entra sólo con el sí del dueño
  // no se publica desde acá. Con la organización escrita se pregunta aunque el comando no sea un único az: el número
  // nombra un solo pedido en esa organización. Su rama, en cambio, se usa sólo con el comando simple, como siempre.
  let ramaDeOrigen = null;
  if (verbo === 'update' || vota) {
    const borrar = az.valorDe(seg, 'delete-source-branch');
    const id = az.valorDe(seg, 'id');
    const abre = vota || abreLaPuerta(seg);
    let leida = null;
    if ((az.necesitaLaRama(seg) || abre) && id && id.literal && /^\d+$/.test(id.texto)) {
      const fuera = fueraDelRepo(seg);
      // la organización a la que va el comando: la escrita o, sin ella, la del repo de la carpeta. En ella el número nombra
      // un solo pedido, sea del repo de la carpeta o de otro: se pregunta directo por la organización
      const orgDestino = orgDelComando(seg) || (repoDeLaCarpeta() && repoDeLaCarpeta().org) || null;
      const directo = Boolean(orgDestino && az.orgName(orgDestino));
      const preguntar = (org, porOrg) => require(path.join(__dirname, '..', 'lib', 'pr-source-branch.js')).ramaDeOrigen({ number: id.texto, cwd: carpeta, org, platform: 'azure', byOrganization: porOrg });
      if (!fuera) leida = directo ? preguntar(orgDestino, true) : preguntar(orgDelComando(seg), false);
      else if (abre && orgUnicaEscrita(seg)) leida = { ...preguntar(orgUnicaEscrita(seg), true), rama: null, motivo: fuera };
      else leida = { rama: null, motivo: fuera, repo: null };
      ramaDeOrigen = leida.rama;
      // sin la rama, `false` pasa igual que antes: el aviso sólo cuando la falta es por no poder leerla
      if (!leida.rama && borrar && az.esCierto(borrar.texto)) console.error(`${TAG} no pude leer la rama del pedido ${id.texto} (${leida.motivo}): juzgo --delete-source-branch sin ella.`);
    }
    if (abre) {
      let delDuenoPub = false;
      let sinLeer = false;
      // un voto con algo que se arma al correr puede ir a otro número que el leído: se juzga como sin leer
      const votoArmado = vota && seg.some((f) => /[$`]/.test(f.texto));
      if (leida && leida.repo && !votoArmado) delDuenoPub = esDelDueno(leida.repo);
      else {
        // Sin saber de qué repo es, lo que no se sabe no está aprobado: frena si la carpeta es la del repo del dueño, o si
        // el pedido puede ser de la organización del repo de mantenimiento (la que az va a usar es ésa, o no se sabe cuál
        // es: sin `--org`, con una variable, dos distintas, una forma que no se lee, o un comando que puede cambiar de
        // carpeta). Pasa sólo si va a otra organización, o si el perfil no declara un repo de mantenimiento.
        const carpetaRepo = repoDeLaCarpeta();
        const m = repoDeMantenimiento();
        if (esDelDueno(carpetaRepo)) delDuenoPub = true;
        else if (m) {
          const org = orgDeLaPublicacion(seg, carpetaRepo);
          // sin `--org` escrita, az va a la organización de la carpeta sólo si la detecta; si no puede (sin permiso ahí),
          // usa la que tiene por defecto. Pasa sólo si la lectura en esa organización contestó, aunque sea «no existe»
          const escrita = Boolean(az.valorDe(seg, 'org') || az.valorDe(seg, 'organization'));
          delDuenoPub = org === null || minuscula(org) === minuscula(m.org) || (!escrita && !(leida && leida.noExiste));
        }
        sinLeer = delDuenoPub;
      }
      // la firma del dueño: el prefijo `TYCON_PRIVATE_PR_PUBLISH=1` pegado al comando. Lo firma sólo el click del dueño
      // (el freno de seguridad lo pide en la ventana, nunca por delegación); acá sólo se anota, y el comando sigue con
      // las demás faltas (la estrategia y la rama)
      // Vale sólo en un comando único: adentro de una sustitución (`echo ok`…``) el freno de seguridad puede no ver la
      // asignación, y entonces nadie pidió el click
      if (delDuenoPub && comandoUnico() && az.tieneEscape(seg, ESCAPE_PUBLICAR_PRIVADO)) {
        constancia('PUBLICAR_PRIVADO', `${ESCAPE_PUBLICAR_PRIVADO}=1: el dueño firmó publicar este pedido del repo que entra sólo con su sí. Queda dicho.`, az.textoDe(seg));
        delDuenoPub = false;
      }
      if (delDuenoPub) {
        huboJuicio = true;
        // sin leerlo, el motivo de la lectura va a la vista: si Azure no contestó, se espera y se prueba otra vez
        const motivo = leida && leida.motivo ? leida.motivo : 'no se preguntó: el número del pedido no se lee';
        problemas.push({ seg, verbo, delDueno: true, publica: true, sinLeer, faltas: [vota ? `${FALTA_VOTAR_DEL_DUENO}${sinLeer ? ` No pude leer de qué repo es (${motivo}).` : ''}` : sinLeer ? faltaPublicarSinLeer(motivo) : FALTA_PUBLICAR_DEL_DUENO] });
        continue;
      }
    }
  }
  // el voto no tiene más reglas: a favor del pedido de otro repo, o con la firma del dueño, pasa
  if (vota) continue;
  const { juzgado, borrador, faltas } = az.faltasDe(seg, { ramaDeOrigen });
  let sobra = false;
  if (az.tieneEscape(seg)) {
    if (faltas.length) {
      constancia('PR_A_MANO', `TYCON_PR_BY_HAND=1: dejo armar el PR a mano. Queda dicho.`, az.textoDe(seg));
      huboEscape = true;
      continue;
    }
    sobra = true;
  }
  // Una línea por tramo: un borrador con el prefijo dice las dos cosas en la misma línea.
  const SOBRA = 'TYCON_PR_BY_HAND=1: el prefijo sobra, este pedido pasa igual sin él; no lo anoto como salteo.';
  if (borrador) {
    const publicar = delDueno
      ? 'Este repo entra sólo con el sí del dueño: pasale el número a quien lo pide. Lo publica una persona, con su sí.'
      : 'Al publicarlo (--draft false) van a hacer falta --auto-complete true --squash false --delete-source-branch <true|false>.';
    console.error(`${TAG} ${sobra ? SOBRA + ' ' : ''}borrador (--draft): no lo freno ahora, un borrador no se completa solo. ${publicar}`);
    continue;
  }
  if (sobra) console.error(`${TAG} ${SOBRA}`);
  if (!juzgado) continue;
  huboJuicio = true;
  if (faltas.length) problemas.push({ seg, verbo, delDueno, faltas });
}

// 🔴 UNA DECISIÓN, UNA LÍNEA — y el veredicto es el que tuvo EL COMANDO, no cada segmento.
// Un comando con dos `pr create` —uno salteado y otro mal armado— escribiría `escape` Y `bloqueo`: dos
// decisiones donde hubo una, y el `escape` quedaría registrado como si algo hubiera pasado cuando
// el comando entero murió en 2 y no corrió nada. Por eso la constancia se escribe ACÁ, una sola vez,
// cuando ya se sabe qué decidió: si frenó es `bloqueo`, si no frenó pero hubo escape es `escape`, y si
// no frenó ni hubo escape es `paso`.
// Sólo se anota si el freno TUVO algo que decidir: juzgó un segmento, o se lo saltearon con el
// escape declarado. Un `--help`, un pull request que va a `dev` o un borrador no son decisiones.
if (huboJuicio || huboEscape) {
  constanciaFreno.anotar({
    freno: 'pr-sin-auto-complete', regla: 'sin-auto-complete',
    veredicto: problemas.length || problemasGh.length ? 'bloqueo' : (huboEscape ? 'escape' : 'paso'), cmd, sesion,
  });
}
// El cartel no nombra la salida puntual: con ella a la vista, el agente la usa sola en vez de armar bien el pedido. La
// explica la guía, para la persona, que es quien decide saltear el freno.
const GUIA_SALTEO = 'guides/safety-guard.md §«Los salteos de los otros frenos»';
if (problemasGh.length) {
  const detalleGh = problemasGh.map((p) => `  ${az.textoDe(p.seg).replace(/\s+/g, ' ').slice(0, 110)}\n${p.faltas.map((f) => `    · ${f}`).join('\n')}`).join('\n');
  console.error(`🔴 Este gh pr merge rompe cómo entra el pedido:
${detalleGh}

Un pedido entra con un commit de merge: los commits individuales quedan en la rama, y el tablero, los latidos de
retrospectiva y las notas de versión los identifican uno por uno. Lo abre y lo hace entrar el skill de merge:

  Skill(skill="tycon-merge-to-main", args="source=<rama> target=main")

Cómo seguir: a mano, \`gh pr merge <n> --merge\` (o \`--merge --auto\`). Para sacar de la cola un pedido en choque
(\`--disable-auto\` no lo saca): la regla «Sacar un pedido de la cola» de las reglas de la plataforma (rules.md de su
integración). Saltear este freno lo decide la persona, no el agente: no le dictes cómo. Si pregunta cómo seguir,
señalale la guía (${GUIA_SALTEO}).`);
}
if (!problemas.length) process.exit(problemasGh.length ? 2 : 0);

const rama = problemas.map((p) => (p.verbo === 'create' ? az.flagDe(p.seg, 'source-branch', 's') : null)).find(Boolean) || '<rama>';
const detalle = problemas.map((p) => {
  const cabeza = az.textoDe(p.seg).replace(/\s+/g, ' ').slice(0, 110);
  const rotulo = p.verbo === 'create' ? 'CREAR' : (p.verbo === 'update' ? 'ACTUALIZAR' : 'NO PUEDO LEER');
  return `  ${rotulo}: ${cabeza}${cabeza.length >= 110 ? '…' : ''}\n${p.faltas.map((f) => `    · ${f}`).join('\n')}`;
}).join('\n');

// En un repo que entra sólo con el sí del dueño hay una sola salida: el borrador. Ni las banderas ni el skill de merge,
// que crean el pedido con auto-completar.
// Publicar un pedido del repo del dueño: la salida es dejarlo en borrador. Si el mismo comando además crea uno, va el
// cartel de crear, que también lo dice.
if (problemas.some((p) => p.delDueno && p.publica) && !problemas.some((p) => p.delDueno && !p.publica)) {
  const dudoso = problemas.every((p) => !p.delDueno || p.sinLeer);
  console.error(`🔴 Este pedido ${dudoso ? 'puede ser' : 'es'} de un repo que entra sólo con el sí del dueño:
${detalle}

Publicarlo, prenderle el auto-completar o completarlo lo hace entrar solo, sin su voto. Lo publica la coordinadora
con la firma del dueño (su click, nunca por delegación), o la persona desde Azure DevOps. Saltear este freno con
otro salteo no reemplaza el sí del dueño.

Cómo seguir: ${dudoso ? 'si el pedido es de otro repo, corré el update solo, con el número y la organización escritos, para que el freno lea de qué repo es; si es del repo del dueño, ' : ''}dejalo en borrador y pasale el número a la coordinadora.`);
  process.exit(2);
}
if (problemas.some((p) => p.delDueno)) {
  console.error(`🔴 Este pedido va a un repo que entra sólo con el sí del dueño:
${detalle}

Ahí el pedido no se completa solo. Se crea en borrador: el mismo create, sin --auto-complete y con

  --source-branch ${rama} --draft true

y se le pasa el número a quien pide el sí. Lo publica una persona, con su sí.

Saltear este freno no reemplaza el sí del dueño.

Cómo seguir: creá el pedido en borrador.`);
  process.exit(2);
}

const soloUpdates = problemas.every((p) => p.verbo === 'update');
// Lo que va a mano: al crear, las tres banderas; al actualizar, sin `--source-branch` (az no lo acepta ahí) y con la
// regla de la rama que el freno leyó del pedido.
const AYUDA_CREATE = `Si de verdad tiene que ir a mano, el comando lleva las tres banderas, explícitas:

  az repos pr create ... --source-branch <rama> --auto-complete true --squash false --delete-source-branch true

(\`--delete-source-branch false\` sólo desde dev, develop, main o master: las demás ramas se borran al entrar.)`;
const AYUDA_UPDATE = `Si de verdad tiene que ir a mano, el mismo update lleva:

  --auto-complete true --squash false --delete-source-branch <true|false>

(El freno lee la rama del pedido: \`true\` desde una rama efímera, \`false\` desde dev, develop, main o master. Si no la
puede leer, va \`false\`.)`;
// Las dos formas legítimas que el freno veía frenadas una y otra vez: el pedido que espera una aprobación (se crea en
// borrador) y el que se retiene apagando la entrada automática (el prefijo es su salida).
const esperaAprobacion = problemas.some((p) => p.verbo === 'create' && !az.esCierto(az.flagDe(p.seg, 'auto-complete')));
const retiene = problemas.some((p) => p.verbo === 'update' && az.esFalso(az.flagDe(p.seg, 'auto-complete')));
const formas = [
  esperaAprobacion ? 'Si el pedido espera una aprobación, crealo en borrador (`--draft true`) y, cuando se apruebe, publicalo con `--draft false --auto-complete true --squash false --delete-source-branch <true|false>` (el freno lee la rama del pedido: `true` desde una rama efímera, `false` desde dev, develop, main o master).' : null,
  retiene ? 'Para retener una entrega ya encolada (apagar la entrada automática), decíselo a la persona: qué pedido y por qué. Saltear este freno lo decide ella.' : null,
].filter(Boolean);
console.error(`🔴 Este pull request se está armando A MANO y no va a quedar bien${soloUpdates ? '' : ' (va a main)'}:
${detalle}

En los repos del equipo un pull request a main lo crea el skill de merge, que además del PR corre
el gate de build y tests y arma el mensaje que queda como descripción:

  Skill(skill="tycon-merge-to-main", args="source=${rama} target=main")

${soloUpdates ? AYUDA_UPDATE : AYUDA_CREATE}
${formas.length ? `\n${formas.join('\n')}\n` : ''}
Un borrador recién creado no se toca (sí al publicarlo). Saltear este freno una vez —por ejemplo para
retener una entrega apagando el auto-complete— lo decide la persona, no el agente: no le dictes cómo. Si
pregunta cómo seguir, señalale la guía (${GUIA_SALTEO}).

Caso que lo motivó: un pull request del backend de un producto, 2026-09-03 — el skill sabía hacerlo bien y
nada obligaba a usarlo.

Cómo seguir: creá el pedido con el skill de merge, o agregale al comando las banderas de arriba.`);
process.exit(2);
