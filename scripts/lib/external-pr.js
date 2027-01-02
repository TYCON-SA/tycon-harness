'use strict';
/**
 * external-pr.js — un pedido de alguien de afuera del equipo no se encola ni se mergea sin la firma del dueño. Lo usa el
 * freno de la sesión (scripts/hooks/safety-guard-pre.sh, regla GIT-C7): con un pedido de afuera pide la firma
 * `escape:external-pr` en la ventana de permiso; si no puede saber de quién es el pedido, frena.
 *
 * POR QUÉ EXISTE. Un repo público recibe pedidos desde forks. La rama principal no exige una aprobación (la regla de
 * GitHub frenaría también los pedidos del equipo, que abre la cuenta del dueño, y su excepción la usarían igual las
 * sesiones): lo único que separa el pedido de afuera de main es que nadie lo encole. Este freno lo hace explícito.
 *
 * LAS FORMAS: `gh pr merge <n>` (con y sin `--auto`; también con la dirección del pedido), `gh api graphql` con
 * `enqueuePullRequest`, `enablePullRequestAutoMerge` o `mergePullRequest`, y `gh api` que escribe sobre
 * `repos/<d>/<r>/pulls/<n>/merge`. `gh pr merge --disable-auto` no encola nada: no es una forma.
 *
 * QUIÉN ES DEL EQUIPO: la lista `pull_requests.team_authors` del perfil del equipo (tycon-config.js), y sólo ella. Un bot es de
 * afuera salvo que esté en la lista (`app/<nombre>`). Sin lista, es del equipo
 * sólo la cuenta con la que el CLI está autenticado en la máquina (la que abre los pedidos del equipo); si no se puede
 * leer, frena.
 *
 * UN PEDIDO DE AFUERA QUE TOCA UN WORKFLOW O UNA CONSTANCIA frena sin ventana: en su CI corre su propio workflow, que
 * puede sacar la marca de copia ajena de la revisión de la base, y su constancia se escribió en la máquina de otra
 * persona. Se reabre en una rama del repo, con sus commits, y la firma del dueño va ahí. Las carpetas salen del
 * inventario de los controles (scripts/ci/controls-from-base.json: la carpeta de cada workflow y los archivos y carpetas
 * de constancias). Un pedido cuyos archivos no se ven todos, o un inventario que no se lee, también frena.
 *
 * LO QUE FRENA SIN VENTANA («no sé de quién es» nunca deja pasar): una forma que no se lee entera (el número o el repo
 * los arma la terminal, corre adentro de otro programa), un `gh pr merge` sin número, un pedido sin repo después de un
 * `cd`, la configuración rota, y un `gh` que no contesta (sin red, sin sesión) o que contesta algo que no se lee.
 *
 * USO
 *   require('./external-pr.js').leer(comando) → [{ repo, numero } | { repo, id } | { ilegible }]
 *   require('./external-pr.js').decidir(comando, { cwd, home, env, run }) → { firmas: [detalle…] } | { frena } | null
 *   node external-pr.js --event-stdin   (el evento del gancho por la entrada) → `firma=<detalle>` o `frena=<motivo>`,
 *     un renglón cada uno; nada si no hay forma. Sale 0 si leyó el evento.
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// el lector común de comandos (U1c): las palabras de cada `gh` y los tramos del comando con sus tuberías
const SP = require('./shell-parse.js');
const gh = SP.lectorDe('gh');

const FIRMA = 'escape:external-pr';
const MUTACION = /\b(enqueuePullRequest|enablePullRequestAutoMerge|mergePullRequest)\b/;
// la de GraphQL, también con la dirección entera del servidor (con `/api` delante en uno propio)
const RUTA_GRAPHQL = /^(?:https?:\/\/[^/\s]+(?:\/api)?)?\/?graphql\/?$/i;
// también con la dirección entera del servidor (con `/api/v3` delante en uno propio) y con `?…` detrás
const RUTA_MERGE = /^(?:https?:\/\/[^/\s]+(?:\/api\/v3)?)?\/?repos\/([^/\s]+\/[^/\s]+)\/pulls\/(\d+)\/merge\/?(?:[?#]\S*)?$/i;
const DIRECCION = /^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)\/?$/i;
// la red gruesa: un texto que nombra una forma, aunque el lector no la encuentre entera
const EN_TEXTO = /merge|enqueuePullRequest/i;
const ESCRIBE = /^(put|post|patch|delete)$/i;
// los verbos de pedidos que sólo leen: la red gruesa no cuenta la palabra «merge» de su --json o su --jq
const VERBOS_QUE_LEEN = new Set(['view', 'list', 'status', 'checks', 'diff']);
const MERGE_CON_VALOR = new Set(['--subject', '-t', '--body', '-b', '--body-file', '-F', '--match-head-commit', '--author-email', '-A', '--repo', '-R']);
const API_CAMPO = new Set(['-f', '--raw-field', '-F', '--field']);
const TIEMPO_GH_MS = 6000;
// lo que cambia la cuenta con que corre el CLI: su grupo `auth` o una variable de su llave o de su configuración
const CAMBIA_CUENTA = /\bauth\s+(switch|login|logout|refresh|setup-git|token)\b|\b(GH_TOKEN|GITHUB_TOKEN|GH_CONFIG_DIR|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN)\s*=/;
// los programas que sólo NOMBRAN el comando que los sigue (lo imprimen o lo buscan): no lo corren (como ci-bypass.js)
const SOLO_NOMBRA = new Set(['echo', 'printf', 'print', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'git', 'man', 'which', 'type', 'cat',
  'less', 'head', 'tail', 'sed', 'awk', 'jq', 'wc', 'sort', 'cut', 'tr', 'ls', 'test', 'write-host', 'write-output', 'select-string']);
const PALABRAS_DE_LA_TERMINAL = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '{', '!']);
const nombreDe = (t) => String(t || '').toLowerCase().replace(/^.*[\\/]/, '').replace(/\.(exe|cmd)$/, '');

/**
 * El repo del comando: `-R`/`--repo` o `GH_REPO` (`{ repo }`), o la carpeta desde donde corre (`{ repo: null, carpeta }`,
 * la del último `cd` literal, o null para la de la sesión). Lo que no se sabe es `{ ilegible }`: el repo o la carpeta
 * que arma la terminal, otro servidor (`GH_HOST`, `--hostname`), o un `gh repo set-default` en la misma línea (cambia el
 * repo de la carpeta después de que el freno preguntó).
 */
function repoDe(c, cmd) {
  if (c.repoDesconocido) return { ilegible: 'el repo lo arma la terminal: escribí -R <organización>/<repo> tal cual' };
  if (/\bGH_HOST\b|--hostname\b|\bGH_ENTERPRISE_TOKEN\b/.test(cmd)) return { ilegible: 'el comando cambia el servidor de GitHub: este freno sólo pregunta al de siempre' };
  if (c.repo) return { repo: c.repo };
  if (/\brepo\s+set-default\b/.test(cmd)) return { ilegible: 'cambia el repo de la carpeta en la misma línea: agregale -R <organización>/<repo> al merge' };
  if (c.cdIncierto || c.cwdDesconocido) return { ilegible: 'cambia a una carpeta que arma la terminal y no dice el repo: agregale -R <organización>/<repo>' };
  return { repo: null, cds: [...(c.cds || [])] };
}

/**
 * La carpeta desde donde corre el `gh` sin repo: los `cd` literales de la línea, cada uno relativo al anterior desde la
 * carpeta de la sesión, con `~` como la casa (como resuelve la terminal; el freno de publicación lee igual). `{ dir }`, o
 * `{ frena }` si no se sabe: un nombre suelto con CDPATH puesto lo busca la terminal en otras carpetas, y una carpeta que
 * no está deja al `gh` sin correr desde ahí. Preguntarle a la plataforma desde otra carpeta dice de quién es el pedido de otro
 * repo: un pedido de afuera pasaría sin firma si el número es del equipo en el repo de la sesión.
 */
function carpetaDe(cds, { cwd, home, env = process.env, comando = '' } = {}) {
  // CDPATH del ambiente, o puesto en la misma línea (`CDPATH=… cd x`, `export CDPATH=…`)
  const conCdpath = Boolean(env.CDPATH) || /(^|[\s;&|(])(export\s+)?CDPATH=/.test(String(comando));
  let dir = cwd;
  let fisica = real(cwd);
  for (const paso of cds || []) {
    const texto = String(paso);
    if (conCdpath && !path.isAbsolute(texto) && !/^(~|\.\.?)($|[\\/])/.test(texto)) {
      return { frena: `\`cd ${texto}\` con CDPATH puesto: la terminal busca esa carpeta en otros lados y no se sabe a qué repo va el merge; agregale -R <organización>/<repo>` };
    }
    const destino = texto.replace(/^~(?=$|[\\/])/, home || os.homedir());
    dir = path.resolve(dir, destino);
    fisica = fisica === null ? null : porElDisco(fisica, destino);
  }
  let esta = false;
  try { esta = fs.statSync(dir).isDirectory(); } catch (_) { esta = false; }
  if (!esta) return { frena: `la carpeta del merge (${dir}) no está: no sé a qué repo va; agregale -R <organización>/<repo>` };
  // la terminal resuelve el `..` por el texto (`cd -L`, lo de siempre) o por el disco (`cd -P`, `set -o physical`): un
  // `..` detrás de un enlace simbólico lleva a carpetas distintas, y no se sabe cuál de las dos usa
  if (fisica === null || real(dir) !== fisica) {
    return { frena: `un \`cd\` pasa por un enlace simbólico y la carpeta del merge depende de cómo lo resuelva la terminal (${dir}): agregale -R <organización>/<repo>` };
  }
  return { dir };
}

/** La ruta real (sin enlaces), o null si no está. */
function real(p) { try { return fs.realpathSync(p); } catch (_) { return null; } }

/** `cd -P`: cada parte de la ruta resuelta en el disco, el `..` sobre la carpeta real; null si una parte no está. */
function porElDisco(desde, texto) {
  // la raíz sale del texto antes de partirlo: en Windows trae la unidad, y `C:` contaba otra vez como la primera parte
  const raiz = path.isAbsolute(texto) ? path.parse(texto).root : '';
  let actual = raiz || desde;
  for (const parte of texto.slice(raiz.length).split(/[\\/]+/)) {
    if (!parte || parte === '.') continue;
    actual = parte === '..' ? path.dirname(actual) : real(path.join(actual, parte));
    if (actual === null) return null;
  }
  return real(actual);
}

/** `gh pr merge`: el pedido, o null si no encola nada. */
function deMerge(ps, c, cmd) {
  const k0 = ps.findIndex((p, k) => k >= 1 && p.literal && p.texto === 'merge');
  let sel = null;
  for (let k = k0 + 1; k < ps.length; k += 1) {
    const p = ps[k];
    if (!p.literal) return { ilegible: 'una palabra de `gh pr merge` la arma la terminal: escribí el número del pedido tal cual' };
    if (p.texto === '--disable-auto') return null;
    if (MERGE_CON_VALOR.has(p.texto)) { k += 1; continue; }
    if (p.texto.startsWith('-')) continue;
    if (sel === null) sel = p.texto;
  }
  if (sel === null) return { ilegible: '`gh pr merge` sin el número del pedido: escribilo, así se sabe de quién es' };
  const d = DIRECCION.exec(sel);
  if (d) return { repo: d[1], numero: Number(d[2]) };
  if (!/^#?\d+$/.test(sel) || Number(sel.replace(/^#/, '')) < 1) return { ilegible: `«${sel}» no es el número de un pedido: escribí el número` };
  const r = repoDe(c, cmd);
  return r.ilegible ? r : { repo: r.repo, cds: r.cds, numero: Number(sel.replace(/^#/, '')) };
}

/**
 * ¿Los campos de una consulta GraphQL a la API dejan ver qué operación corre? Una sola consulta (el programa se queda con la última: una
 * segunda la pisa), sin `operationName` (con varias operaciones en el texto, elige cuál corre), sin `--input` (el cuerpo
 * sale de un archivo y la consulta que se ve no es la que corre), y cada otro campo con su clave escrita tal cual: una
 * clave que arma la terminal puede ser `operationName`.
 */
function camposDeLectura(valores, ps) {
  if (valores.filter((v) => /^query=/.test(String(v.texto))).length !== 1) return false;
  if (ps.some((p) => /^--input(=|$)/.test(String(p.texto)))) return false;
  // la ruta y nada más suelto, y ninguna opción corta en racimo (`-if` es `-i -f`: el campo que sigue no se leería)
  const { sueltas } = partesDeApi(ps);
  if (sueltas.length !== 1) return false;
  // nada armado por la terminal, salvo el valor de un campo (`valorQueSeLee`): una palabra que se parte en varias puede
  // sumar campos (otra consulta, operationName) que nadie leyó
  for (let k = 1; k < ps.length; k += 1) if (!ps[k].literal && !valorQueSeLee(ps[k], ps[k - 1])) return false;
  if (ps.slice(1).some((p) => p.literal && /^-[A-Za-z]{2,}/.test(String(p.texto)) && !/^-[fF]./.test(String(p.texto)))) return false;
  return valores.every((v) => {
    const t = String(v.texto);
    if (/^query=/.test(t)) return true;
    // la clave escrita tal cual, sin corchetes (`operationName[]`, `operationNam[e]` también la nombran)
    const clave = /^([A-Za-z_]\w*)=/.exec(t);
    return Boolean(clave) && clave[1] !== 'operationName';
  });
}

/**
 * ¿La palabra `p`, que arma la terminal, es sólo el VALOR de un campo de la consulta (T-922)? `-F n="$n"`, `-F "n=$n"`,
 * `-Fn="$n"`, `--field n="$n"`: la clave escrita tal cual (letras, sin `$` ni corchetes) y que no es `query` ni
 * `operationName`, y la palabra entera llega como UNA sola (`unaSola` del lector: ni `$n` sin comillas, ni `"$@"`, ni un
 * comodín). El valor de una variable de GraphQL no cambia qué operación corre; la clave o una palabra de más, sí.
 */
function valorQueSeLee(p, anterior) {
  if (!p || p.unaSola !== true) return false;
  const t = String(p.texto);
  let campo = null;
  if (anterior && anterior.literal && API_CAMPO.has(anterior.texto)) campo = t;
  else if (/^-[fF]./.test(t)) campo = t.slice(2).replace(/^=/, '');
  else if (/^--(raw-field|field)=/.test(t)) campo = t.replace(/^--(raw-field|field)=/, '');
  if (campo === null) return false;
  const clave = /^([A-Za-z_]\w*)=/.exec(campo);
  return Boolean(clave) && clave[1] !== 'query' && clave[1] !== 'operationName';
}

/** Las partes de un pedido a la API: los campos (`-f`, `-F`, …), las palabras sueltas (la ruta primero) y el método. */
function partesDeApi(ps) {
  const valores = [];
  const sueltas = [];
  let metodo = null;
  for (let k = 1; k < ps.length; k += 1) {
    const p = ps[k];
    const t = p.texto;
    if (p.literal && API_CAMPO.has(t)) { const v = ps[k + 1]; k += 1; if (v) valores.push(v); continue; }
    // pegado a la opción, con o sin `=` (`-fquery=…`, `-f=query=…`), también si la terminal arma el resto
    if (/^(-f|-F)./.test(t)) { valores.push({ texto: t.slice(2).replace(/^=/, ''), literal: p.literal }); continue; }
    if (/^--(raw-field|field)=/.test(t)) { valores.push({ texto: t.replace(/^--(raw-field|field)=/, ''), literal: p.literal }); continue; }
    if (p.literal && (t === '-X' || t === '--method')) { const v = ps[k + 1]; k += 1; metodo = v && v.literal ? v.texto : '?'; continue; }
    // el método pegado y armado por la terminal (`-X"$m"`) no se sabe: no es una palabra suelta que ocupe el lugar de
    // la ruta (revisión de Fable de T-922)
    if (/^-i*X./.test(t)) { metodo = p.literal ? t.replace(/^-i*X=?/, '') : '?'; continue; }
    if (/^--method=/.test(t)) { metodo = p.literal ? t.slice(9) : '?'; continue; }
    // otra opción armada por la terminal (`-H"$h"`): tampoco es la ruta
    if (!p.literal && /^-/.test(t)) continue;
    // un racimo de opciones cortas con el valor en la palabra que sigue (`-iX PUT`, `-iH h`): como el CLI, cada `i` es un
    // interruptor y la primera letra que lleva valor se lleva el resto del racimo o, si no queda nada, la palabra que
    // sigue. Una letra que este lector no conoce puede ser cualquier cosa: el método no se sabe (T-1027)
    if (p.literal && /^-[A-Za-z]{2,}$/.test(t)) {
      const letras = t.slice(1).replace(/^i+/, '');
      const l = letras[0];
      const resto = letras.slice(1);
      if (l === undefined) continue;
      if (l === 'X') { if (resto) metodo = resto; else { const v = ps[k + 1]; k += 1; metodo = v && v.literal ? v.texto : '?'; } continue; }
      if (l === 'f' || l === 'F') { if (resto) valores.push({ texto: resto, literal: true }); else { const v = ps[k + 1]; k += 1; if (v) valores.push(v); } continue; }
      if ('Hpqt'.includes(l)) { if (!resto) k += 1; continue; }
      metodo = '?';
      continue;
    }
    if (p.literal && /^-/.test(t)) { if (['-H', '--header', '-q', '--jq', '-t', '--template', '--hostname', '--input', '-p', '--preview', '--cache'].includes(t)) k += 1; continue; }
    sueltas.push(p);
  }
  return { valores, sueltas, metodo };
}

/**
 * ¿Este pedido a la API es una consulta GraphQL que sólo lee (T-892)? Escrito entero tal cual (nada que arme la terminal, ni
 * cortado por una sustitución), la ruta `graphql`, una sola consulta en su campo, sin mutación y con campos que se leen
 * (`camposDeLectura`). Para la red gruesa de `leer`: un pedido así, adentro de una sustitución, ya se leyó.
 */
function consultaDeLectura(ps, c = {}) {
  // cortado por una sustitución sin comillas: lo que sigue al corte no se leyó. «Lo arma la terminal» (`gh.ARMADO`) sí
  // puede quedar: cada palabra armada tiene que ser el valor de un campo que se lee (`camposDeLectura`, T-922)
  if ((c.ilegible || []).some((m) => m !== gh.ARMADO)) return false;
  // lo que va antes del grupo no está en las palabras: un repo que arma la terminal (`gh -R $r api …`) puede partirse y
  // sumar opciones (`--input`) que nadie leyó (pase adversarial de T-922)
  if (c.repoDesconocido) return false;
  const { valores, sueltas } = partesDeApi(ps);
  const ruta = sueltas[0];
  if (!ruta || !ruta.literal || !RUTA_GRAPHQL.test(ruta.texto) || sueltas.length > 1) return false;
  const consulta = valores.find((v) => /^query=/.test(String(v.texto)));
  if (!consulta || /^query=(@|-$)/.test(String(consulta.texto))) return false;
  if (!consulta.literal) return false;
  const t = String(consulta.texto).slice('query='.length);
  return !MUTACION.test(t) && !/\bmutation\b/i.test(t) && camposDeLectura(valores, ps);
}

/**
 * ¿Este pedido a la API es una consulta REST que sólo lee (un GET; T-1027)? Un GET no encola ni mergea, sea cual sea su
 * ruta (`…/alerts?ref=refs/pull/<n>/merge`, `pulls/<n>/merge` para ver si ya entró). Escribe con un método que no es GET,
 * con campos (`-f`, `-F`: el CLI manda POST) o con `--input`. La ruta puede armarla la terminal si llega como UNA sola
 * palabra (entre comillas: `"repos/…/pull/$n/$r"`): no suma opciones. Cualquier otra palabra armada (puede traer `-X
 * PUT`), una opción en racimo (`-iX`), un encabezado que nombra el método o una ruta `graphql` no se leen como lectura.
 * La de una ejecución de la CI (`repos/<r>/actions/jobs/$id/logs`) se lee también sin comillas: la variable es su número.
 * Límite: un valor con blancos sí podría sumar opciones, y acá no se ve.
 */
const CI_RUN_ROUTE = /^\/?repos\/(?:[\w.-]+\/[\w.-]+|\$\w+)\/actions\/(?:runs|jobs)\/\$\w+(?:\/[\w/?=&-]*)?$/;
function getQueSoloLee(ps, c = {}) {
  if ((c.ilegible || []).some((m) => m !== gh.ARMADO)) return false;
  const { valores, sueltas, metodo } = partesDeApi(ps);
  const ruta = sueltas[0];
  if (!ruta || sueltas.length !== 1 || RUTA_GRAPHQL.test(String(ruta.texto))) return false;
  if (!ruta.literal && ruta.unaSola !== true && !CI_RUN_ROUTE.test(String(ruta.texto))) return false;
  if (valores.length > 0 || (metodo !== null && !/^get$/i.test(metodo))) return false;
  for (let k = 1; k < ps.length; k += 1) {
    const p = ps[k];
    const t = String(p.texto);
    if (p !== ruta && !p.literal) return false;
    if (/^--input(=|$)/.test(t)) return false;
    if (p.literal && /^-[A-Za-z]{2,}/.test(t)) return false;
    if ((t === '-H' || t === '--header') && ps[k + 1] && /method/i.test(String(ps[k + 1].texto))) return false;
    if (/^(--header=|-H.)/.test(t) && /method/i.test(t)) return false;
  }
  return true;
}

/** `gh api`: el pedido de una mutación o de la ruta de merge, o null si no es una forma. */
function deApi(ps, c, cmd) {
  const { valores, sueltas, metodo } = partesDeApi(ps);
  const ruta = sueltas[0];
  if (!ruta) return null;
  // una consulta REST que sólo lee no encola nada, aunque su ruta la arme la terminal (T-1027)
  if (getQueSoloLee(ps, c)) return null;
  if (ruta.literal && RUTA_GRAPHQL.test(ruta.texto)) {
    // cortado por una sustitución sin comillas, dos consultas (la segunda pisa a la primera) o el cuerpo desde un archivo
    // (`--input`): no se ve qué corre
    if (c && (c.ilegible || []).some((m) => m !== gh.ARMADO)) return { ilegible: 'la consulta GraphQL sigue en una sustitución sin comillas, que no se lee: poné la sustitución entre comillas (`-f id="$(…)"`) o escribilo en su forma exacta, solo' };
    if (valores.filter((v) => /^query=/.test(String(v.texto))).length > 1) return { ilegible: 'la consulta GraphQL trae dos consultas: escribí una sola, tal cual' };
    if (ps.some((p) => /^--input(=|$)/.test(String(p.texto)))) return { ilegible: 'el cuerpo de la consulta GraphQL sale de un archivo (--input): escribí la consulta tal cual' };
    const consulta = valores.find((v) => /^query=/.test(v.texto));
    // una consulta que arma la terminal, en un comando que nombra la forma: no se sabe qué corre (el lector no sabe qué
    // iba entre comillas). Para leer un pedido por su número en un bucle, el comando que muestra el pedido ya se lee (T-892)
    if (consulta && !consulta.literal) return { ilegible: 'la consulta GraphQL la arma la terminal: escribila tal cual (para mirar un pedido por número en un bucle, usá el comando que muestra el pedido con --json)' };
    // la que sale de un archivo o de la entrada (`query=@archivo`, `query=-`) no se ve: puede traer una mutación
    if (consulta && /^query=(@|-$)/.test(consulta.texto)) return { ilegible: 'la consulta de `gh api graphql` sale de un archivo: escribila tal cual' };
    if (!consulta || !MUTACION.test(consulta.texto)) return null;
    const pedidos = [];
    for (const m of consulta.texto.matchAll(/pullRequestId\s*:\s*(?:"([^"\\]+)"|\$([A-Za-z_]\w*)|([^\s,})]+))/g)) {
      if (m[1]) { pedidos.push({ id: m[1] }); continue; }
      if (!m[2]) return { ilegible: 'no se lee qué pedido encola la consulta: escribí su id tal cual' };
      const vs = valores.filter((x) => x.texto.startsWith(`${m[2]}=`));
      if (vs.length !== 1 || !vs[0].literal || /^@/.test(vs[0].texto.slice(m[2].length + 1))) {
        return { ilegible: 'no se lee qué pedido encola la consulta (su variable falta, se repite o sale de un archivo): escribí su id tal cual' };
      }
      pedidos.push({ id: vs[0].texto.slice(m[2].length + 1) });
    }
    // una mutación sin `pullRequestId` a la vista: no se sabe qué pedido es
    const mutaciones = (consulta.texto.match(new RegExp(MUTACION.source, 'g')) || []).length;
    if (!pedidos.length || pedidos.length < mutaciones) return { ilegible: 'no se lee qué pedido encola cada mutación de la consulta: escribí sus ids tal cual' };
    return pedidos;
  }
  // la ruta de merge escrita tal cual en cualquier lugar, con una palabra que arma la terminal (puede traer el método o
  // correr la ruta, con el método en una variable delante de la ruta): no se sabe qué corre (revisión de Fable de T-922)
  if (sueltas.some((x) => x.literal && RUTA_MERGE.test(x.texto)) && ps.slice(1).some((p) => !p.literal)) {
    return { ilegible: 'la ruta de merge va con una palabra que arma la terminal: escribí el comando en su forma exacta, solo' };
  }
  // la ruta de merge que no queda primera (una opción que este lector no conoce se llevó otra palabra): no se sabe cuál
  // es la ruta ni con qué método va (T-1027)
  if (sueltas.length > 1 && sueltas.slice(1).some((x) => RUTA_MERGE.test(String(x.texto)))) {
    return { ilegible: 'no se sabe cuál es la ruta del pedido a la API: escribí el comando en su forma exacta, solo' };
  }
  if (!ruta.literal) return EN_TEXTO.test(ruta.texto) ? { ilegible: 'la ruta de `gh api` la arma la terminal: escribila tal cual' } : null;
  const m = RUTA_MERGE.exec(ruta.texto);
  if (!m) return null;
  // leer si el pedido ya entró (GET) no mergea nada: escribe con un método, o con campos o `--input` sin método
  const escribe = metodo ? (metodo === '?' || ESCRIBE.test(metodo)) : (valores.length > 0 || ps.some((p) => p.literal && /^--input/.test(p.texto)));
  return escribe ? { repo: m[1], numero: Number(m[2]) } : null;
}

/**
 * ¿El texto nombra una orden de merge o de encolado, y no sólo un campo que se lee (T-1027)? Una palabra con «merge»
 * pegado a otras letras (`mergeStateStatus`, `mergeable`, `mergedAt`, `merge_group`, `isInMergeQueue`) es un campo de una
 * consulta, no una orden. Las órdenes se quedan: «merge» suelta (el verbo, el final de la ruta, `--merge`, una variable
 * con el verbo) y las mutaciones de GraphQL. Tampoco lo son la rama de prueba de un pedido (`refs/pull/<n>/merge`) ni
 * `git merge-tree` y `git merge-base`, que comparan ramas. Sólo para la red gruesa: cada comando se sigue leyendo entero.
 */
const NOT_A_PR_MERGE = /\brefs\/pull\/[^\s/]+\/merge\b|\bmerge-(?:tree|base)\b/g;
function nombraUnaOrden(cmd) {
  const sinCampos = cmd.replace(NOT_A_PR_MERGE, '').replace(/[A-Za-z0-9_]*merge[A-Za-z0-9_]*/gi, (w) => (/^merge$/i.test(w) || MUTACION.test(w) ? w : ''));
  return EN_TEXTO.test(sinCampos);
}

/** Los pedidos que el comando encola o mergea: `{ repo, numero }`, `{ repo, id }` o `{ ilegible }`. */
// las opciones de `gh` que sólo muestran algo, sin subcomando
const SOLO_AYUDA = new Set(['--version', '--help', '-h']);

function leer(comando) {
  const cmd = String(comando || '');
  if (!EN_TEXTO.test(cmd)) return [];
  const out = [];
  for (const c of gh.comandosGh(cmd, 0, {})) {
    const ps = c.palabras || [];
    const verbo = c.verbo || c.verboTrasOpciones;
    // `echo gh …`, `grep … gh`: lo nombra, no lo corre
    if (c.porOtroPrograma && !c.loLanzaOtro && SOLO_NOMBRA.has(nombreDe(c.lanzadoPor))) continue;
    let f = null;
    if (c.grupo === 'pr' && verbo === 'merge') f = deMerge(ps, c, cmd);
    else if (c.grupo === 'api') f = deApi(ps, c, cmd);
    else if (c.grupo === null && (c.ilegible.length || ps.some((p) => !p.literal))) {
      out.push({ ilegible: `${c.ilegible[0] || 'el `gh` lo arma la terminal'}: escribí el comando en su forma exacta, solo` });
      continue;
    } else if (c.grupo === 'pr' && ps[1] && !ps[1].literal) f = { ilegible: 'el verbo de `gh pr` lo arma la terminal: escribilo tal cual' };
    if (!f) continue;
    if (Array.isArray(f)) {
      if (c.enSustitucion || c.porOtroPrograma || c.loLanzaOtro) out.push({ ilegible: `lo corre ${c.lanzadoPor || 'otro programa'}: escribí el comando en su forma exacta, solo` });
      else out.push(...f);
      continue;
    }
    if (!f.ilegible && (c.enSustitucion || (c.porOtroPrograma && !c.loLanzaOtro) || c.loLanzaOtro)) {
      f = { ilegible: `lo corre ${c.lanzadoPor || 'otro programa'}: escribí el comando en su forma exacta, solo` };
    }
    out.push(f);
  }
  // la forma está en el texto y el lector no la encontró: no se sabe qué pedido es. También detrás de un `echo`, un
  // `grep` o un `git` del principio (`echo; <consulta> | bash`): lo que nombran va en sus palabras, y la red sólo
  // cuenta los `gh` que el lector encuentra como comandos (T-990)
  if (!out.length) {
    // un comando de pedidos con un verbo de lectura escrito tal cual (el número puede ir en una variable) ya se leyó: la
    // palabra «merge» en su --json o su --jq es un campo, no un merge. Sólo por lista y sólo esos verbos: una consulta a
    // la API acepta opciones pegadas (`-iX PUT`) que no se leen con certeza, y sigue en la red. Nunca cuenta lo lanzado
    // por otro programa (`xargs -I{}`, `timeout`), una palabra con un `{}` que se llena al correr, ni un comando cuya
    // salida corre otra terminal (`| bash`).
    // Una palabra de la terminal delante (el `do` de un bucle, el `then` de un `if`, un `!`) no es otro programa: el `gh`
    // corre con sus argumentos a la vista, como solo.
    // (`|&` también: manda la salida y los errores a la terminal; pase adversarial de T-922)
    // Por LISTA CERRADA de lo que sólo lee la salida (revisión de Fable de T-922): una lista de terminales siempre deja
    // fugas (`| nice bash`, `| "bash"`, `| { bash; }`, `| tee >(bash)`, `| while read l; do eval …`)
    const correLaSalida = salidaAOtroPrograma(cmd);
    // lanzado por la palabra de un bucle o de un `if` sin nada en el medio (el lector dice el lanzador de afuera y el
    // inmediato; con xargs detrás del `do`, el inmediato es xargs, que le puede sumar palabras): corre como solo
    const porLaTerminal = (c) => PALABRAS_DE_LA_TERMINAL.has(nombreDe(c.lanzadoPor)) && PALABRAS_DE_LA_TERMINAL.has(nombreDe(c.lanzadorInmediato));
    const loLanzaUnPrograma = (c) => (c.porOtroPrograma || c.loLanzaOtro) && !PALABRAS_DE_LA_TERMINAL.has(nombreDe(c.lanzadoPor));
    const yaLeido = (c) => {
      const ps = c.palabras || [];
      if (correLaSalida || loLanzaUnPrograma(c) || ps.some((p) => /\{\}/.test(p.texto))) return false;
      // una consulta GraphQL que sólo lee, escrita entera, en una sustitución (T-892), o lanzada por la palabra de un
      // bucle o de un `if` sin nada en el medio (T-922: el lector dice el lanzador inmediato; con un programa en el
      // medio, como xargs detrás del `do`, no es una palabra de la terminal, y le sumaría argumentos que nadie leyó)
      if (c.grupo === 'api') {
        const solo = !c.porOtroPrograma && !c.loLanzaOtro;
        return (solo || porLaTerminal(c)) && (consultaDeLectura(ps, c) || getQueSoloLee(ps, c));
      }
      if (c.grupo !== 'pr') return false;
      return !!(ps[1] && ps[1].literal) && VERBOS_QUE_LEEN.has(c.verbo || c.verboTrasOpciones);
    };
    // un `gh` suelto, o con sólo --version o --help, muestra su ayuda o su versión: no corre ningún pedido. Escrito tal
    // cual, no armado por la terminal ni lanzado por otro programa
    const soloAyuda = (c) => {
      const ps = c.palabras || [];
      return c.grupo === null && !(c.ilegible || []).length && !c.enSustitucion && !c.porOtroPrograma && !c.loLanzaOtro
        && ps.every((p) => p.literal && SOLO_AYUDA.has(p.texto));
    };
    // un pedido a la API con la ruta armada por la terminal que puede escribir (con método, campos, --input u otra palabra armada,
    // o una ruta que se parte) tampoco se leyó: la ruta puede ser la del merge (revisión de Fable de T-922)
    const apiConRutaArmada = (c) => {
      if (c.grupo !== 'api') return false;
      const ps = c.palabras || [];
      const { valores, sueltas, metodo } = partesDeApi(ps);
      const ruta = sueltas[0];
      if (!ruta || ruta.literal) return false;
      return ruta.unaSola !== true || valores.length > 0 || (metodo !== null && !/^get$/i.test(metodo))
        || ps.some((p) => /^--input/.test(String(p.texto))) || ps.slice(1).some((p) => !p.literal && p !== ruta);
    };
    // si la salida corre en otro programa, cualquier pedido a la API o de pedidos cuenta, también el suelto (el de una
    // sustitución de proceso)
    // una consulta GraphQL que no se lee como de lectura y trae algo armado, o no muestra su consulta: otra palabra puede
    // ser la consulta (`-fquery=mutation…` en una variable); cuenta también la suelta (última mirada de Fable de T-922)
    const graphqlNoLeida = (c) => {
      if (c.grupo !== 'api') return false;
      const ps = c.palabras || [];
      const { valores, sueltas } = partesDeApi(ps);
      if (!sueltas[0] || !sueltas[0].literal || !RUTA_GRAPHQL.test(sueltas[0].texto) || consultaDeLectura(ps, c)) return false;
      return ps.slice(1).some((p) => !p.literal) || !valores.some((v) => v.literal && /^query=/.test(String(v.texto)));
    };
    // un `gh` que puede esconder una orden (sin grupo, con la ruta o la consulta armadas, con su salida corriendo en
    // otro programa, o lanzado por uno que le puede sumar palabras, como xargs) cuenta siempre; uno en una sustitución,
    // sólo si el texto nombra una orden y no apenas campos que se leen (`mergeStateStatus`, `merged`; T-1027)
    const ordenEnElTexto = nombraUnaOrden(cmd);
    const nombra = gh.comandosGh(cmd, 0, {}).some((c) => !yaLeido(c) && !soloAyuda(c) && (c.grupo === null || apiConRutaArmada(c) || graphqlNoLeida(c)
      || (correLaSalida && (c.grupo === 'api' || c.grupo === 'pr')) || (c.porOtroPrograma && !(porLaTerminal(c) && !c.repoDesconocido) && !SOLO_NOMBRA.has(nombreDe(c.lanzadoPor)))
      || (ordenEnElTexto && c.enSustitucion)));
    if (nombra || mergeEnUnCuerpoQueCorre(cmd)) out.push({ ilegible: 'el comando nombra un merge que este freno no lee entero: escribilo en su forma exacta, solo' });
  }
  return out;
}

// Los programas que sólo leen lo que les llega por una tubería: no corren nada de ese texto
const LECTORES_DE_SALIDA = new Set(['jq', 'grep', 'egrep', 'fgrep', 'rg', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'tr', 'cat', 'column', 'comm', 'diff', 'paste']);
// los que leen con un guion propio (T-1027): pasan sólo con el guion a la vista y sin nada que corra un comando
// (`filtroQueSoloLee`). Con otra forma, como cualquier programa fuera de la lista
const FILTROS_CON_GUION = new Set(['awk', 'gawk', 'mawk', 'nawk', 'sed', 'tee']);
const NOMBRES_DE_LECTORES = [...LECTORES_DE_SALIDA, ...FILTROS_CON_GUION].join('|');
// una palabra que no corta (para los nombres de una función de zsh, que puede definir varios a la vez)
const PALABRA = '[^\\s;&|(){}]+';
const LECTOR_REDEFINIDO = new RegExp([
  // `cat() …`, `function cat …`, y en zsh varios nombres a la vez (`x cat() { …; }`, `function x cat { …; }`)
  `(?:^|[\\s;&|({])(?:function\\s+)?(?:${NOMBRES_DE_LECTORES})\\s*\\(\\s*\\)`,
  `\\bfunction\\s+(?:${PALABRA}\\s+)*(?:${NOMBRES_DE_LECTORES})\\b`,
  `(?:^|[;&|\\n({])\\s*(?:${PALABRA}\\s+)*(?:${NOMBRES_DE_LECTORES})(?:\\s+${PALABRA})*\\s*\\(\\s*\\)\\s*\\{`,
  `\\balias\\b[^\\n;&|]*?\\b(?:${NOMBRES_DE_LECTORES})=`,
  // el PATH (también entre comillas, `export "PATH=…"`), y el arreglo `path` de zsh (no el `&path=` de una dirección)
  `(?:^|[\\s;&|({])["']?(?:(?:export|typeset|declare)\\s+(?:-\\w+\\s+)*["']?)?(?:PATH(?:\\+?=|\\[)|path(?:\\+?=\\(|\\[))`,
  `\\bhash\\s+-p\\b`,
].join('|'));
// Lo que el lector común anota cuando algo corre un texto o un programa que no se ve: la salida de un `gh` puede ir ahí
// (`bash <<< "$(gh …)"`, `x=$(gh …); $x`; T-990)
const DUDA_QUE_CORRE = /^un programa que no se sabe|^lo que le llega a .+ por la entrada no se sabe|^el texto (?:codificado )?que corre|^un archivo que se corre|^el guion que corre|lee comandos de la entrada|corre su propio guion|puede correr|^la etapa que recibe por la tubería no tiene programa/;
// lo que un guion de awk necesita para correr un comando o cargar otro código: con cualquiera, no es un lector. `system`,
// `getline` (desde un comando), una tubería (`print | "sh"`, `|&`) y `@` (cargar una extensión). Python no se lee: un
// nombre se arma de pedazos (`sys.modules["o"+"s"]`) y ninguna lista alcanza
const AWK_QUE_CORRE = /system|getline|@|ENVIRON|PROCINFO|(?<!\|)\|(?!\|)/;
const AWK_NOMBRES_QUE_CORREN = /system|getline|@|ENVIRON|PROCINFO/;
/**
 * El guion de awk sin sus textos ("…") ni sus expresiones regulares: un `|` ahí no es una tubería. Se lee de izquierda
 * a derecha, como awk: un `/` abre una expresión sólo donde empieza un operando (al principio, o detrás de `(`, `{`, `;`,
 * `,`, `!`, `~`, `&&` o `||`); en otro lugar es una división, y lo que sigue se mira. Adentro de una expresión, un
 * `[…]` puede llevar `/`. Un texto o una expresión sin cerrar: se devuelve con un `|`, que frena.
 */
function awkSinLiterales(guion) {
  let out = '';
  let previo = '';   // el último carácter que no es blanco, fuera de textos y expresiones
  for (let k = 0; k < guion.length; k += 1) {
    const ch = guion[k];
    if (ch === '"') {
      k += 1;
      while (k < guion.length && guion[k] !== '"') { if (guion[k] === '\\') k += 1; k += 1; }
      if (k >= guion.length) return `${out}|`;
      out += '""'; previo = '"'; continue;
    }
    const abre = previo === '' || /[({;,!~]/.test(previo) || /(&&|\|\|)\s*$/.test(out);
    if (ch === '/' && abre) {
      k += 1;
      let corchete = false;
      while (k < guion.length && (corchete || guion[k] !== '/')) {
        if (guion[k] === '\\') k += 1;
        else if (guion[k] === '[') corchete = true;
        else if (guion[k] === ']') corchete = false;
        k += 1;
      }
      if (k >= guion.length) return `${out}|`;
      out += '//'; previo = '/'; continue;
    }
    out += ch;
    if (!/\s/.test(ch)) previo = ch;
  }
  return out;
}
const SED_QUE_LEE = /^(?:(?:\d+|\$|\/[^/\n]*\/)(?:,(?:\d+|\$|\/[^/\n]*\/))?[pdq]|s([^\w\s\\])(?:(?!\1)[^\n])*\1(?:(?!\1)[^\n])*\1[gpI0-9]*)$/;

/**
 * ¿La palabra llega tal cual, sin nada que arme la terminal? Entre comillas simples, todo; entre dobles, nada de `$`,
 * comillas invertidas ni `\`; sin comillas, tampoco comodines, llaves ni `~`. Comillas sin cerrar: no.
 */
function palabraALaVista(raw) {
  let q = null;
  for (let k = 0; k < raw.length; k += 1) {
    const ch = raw[k];
    if (q === "'") { if (ch === "'") q = null; continue; }
    if (ch === '$' || ch === '`' || ch === '\\') return false;
    if (q === '"') { if (ch === '"') q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; continue; }
    if (/[*?[{~]/.test(ch)) return false;
  }
  return q === null;
}

/** La palabra como la recibe el programa: sin las comillas de la terminal (sólo para una que `palabraALaVista` aceptó). */
function sinComillas(raw) {
  let out = '';
  let q = null;
  for (const ch of raw) {
    if (q) { if (ch === q) q = null; else out += ch; continue; }
    if (ch === "'" || ch === '"') { q = ch; continue; }
    out += ch;
  }
  return out;
}

/**
 * ¿La etapa es awk, sed o tee que sólo lee lo que le llega (T-1027)? El guion entero a la vista (cada palabra sin nada
 * que arme la terminal fuera de comillas simples), sin redirecciones, y nada en el guion que corra un comando o cargue
 * otro código. awk sólo con `-F` y `-v`. Otra forma (el guion en un archivo, `-f`) no se lee: como cualquier programa
 * fuera de la lista de lectores.
 */
function filtroQueSoloLee(items) {
  if (!items.length || items.some((it) => it.type !== 'word' || !palabraALaVista(String(it.raw)))) return false;
  const prog = nombreDe(items[0].raw);
  if (!FILTROS_CON_GUION.has(prog)) return false;
  const palabras = items.slice(1).map((it) => sinComillas(String(it.raw)));
  // tee copia lo que recibe a archivos con su nombre a la vista y lo sigue pasando: no corre nada (la etapa que sigue se
  // mira aparte). Sin opciones que no sean `-a`
  if (prog === 'tee') return palabras.every((t) => t === '-a' || !t.startsWith('-'));
  // sed, sólo con las formas que no pueden correr ni escribir nada: un rango que imprime, borra o corta (`1,10p`,
  // `/x/d`, `5q`) y un reemplazo con banderas `g`, `p`, `I` o un número (la `e` de GNU corre la línea; la `w` escribe)
  if (prog === 'sed') {
    let guiones = 0;
    for (let k = 0; k < palabras.length; k += 1) {
      const t = palabras[k];
      if (t === '-n' || t === '-E' || t === '-r') continue;
      if (t === '-e') { k += 1; if (!SED_QUE_LEE.test(String(palabras[k]))) return false; guiones += 1; continue; }
      if (t.startsWith('-')) return false;
      if (guiones > 0) return false;   // un archivo después del guion: lee el archivo, no la tubería
      if (!SED_QUE_LEE.test(t)) return false;
      guiones += 1;
    }
    return guiones > 0;
  }
  let guion = null;
  for (let k = 0; k < palabras.length; k += 1) {
    const t = palabras[k];
    if (guion === null && /^-F./.test(t)) continue;
    if (guion === null && (t === '-F' || t === '-v')) { k += 1; continue; }
    if (guion === null && t.startsWith('-')) return false;
    if (guion === null) { guion = t; continue; }
  }
  if (guion === null || AWK_QUE_CORRE.test(guion.replace(/\|\|/g, ''))) return guionDeAwkSinAmbiguedad(guion);
  return true;
}

/**
 * Un `|` adentro de un texto o una expresión de awk no es una tubería, pero dónde empieza cada uno depende de leer bien
 * cada `/` (división o expresión). Se le cree a `awkSinLiterales` sólo cuando no hay con qué engañarla: sin `#` (un
 * comentario corta la lectura) y con textos o con expresiones, no con los dos (una comilla adentro de una expresión mal
 * leída, o una barra adentro de un texto, corren el resto). Los nombres que corren algo cuentan aunque estén en un texto.
 */
function guionDeAwkSinAmbiguedad(guion) {
  if (guion === null || AWK_NOMBRES_QUE_CORREN.test(guion) || guion.includes('#')) return false;
  if (guion.includes('"') && guion.includes('/')) return false;
  return !AWK_QUE_CORRE.test(awkSinLiterales(guion));
}

/**
 * ¿Alguna tubería del comando (`|` o `|&`) manda la salida a algo que no es un lector de la lista, escrito tal cual?
 * Lo lee el lector común (`leerComando` de shell-parse.js, U1c): entrega cada etapa que recibe por la tubería la salida
 * de la de antes (`etapasPorTuberia`), también adentro de una sustitución entre comillas (`x="$(gh … | bash)"`). El
 * patrón de un `case` (`MERGED*|CLOSED*)`) no es una tubería (T-979). La etapa que recibe se mira por su primera palabra
 * como está escrita: sin comillas, `$`, barras ni comodines, y de la lista; lo mismo que decidía el freno de antes.
 */
function salidaAOtroPrograma(cmd) {
  // bash quita cada `\` de fin de renglón antes de armar los operadores (`|\⏎& bash` es `|& bash`), y el lector común no
  // siempre lo hace: se mira también el comando con esos renglones juntos, como lo leía main. Las dos formas, porque
  // juntarlos adentro de un heredoc con comillas lo cambia: frena si cualquiera frena (revisión de Fable de T-990)
  // el mismo reemplazo que el de main (`fichas` de shell-parse.js): una `\\` escapada delante del salto no lo une
  const unido = cmd.replace(/(?<!\\)((?:\\\\)*)\\\r?\n/g, '$1');
  if (salidaAOtroProgramaEnElTexto(cmd)) return true;
  return unido !== cmd && salidaAOtroProgramaEnElTexto(unido);
}

/** ¿El carácter de la posición `k` va escapado? (una cantidad impar de `\\` delante) */
function escapadoEn(texto, k) {
  let b = 0;
  while (k - 1 - b >= 0 && texto[k - 1 - b] === '\\') b += 1;
  return b % 2 === 1;
}

/**
 * ¿Alguna tubería (`|` o `|&`) lleva a un `((`, con blancos, `\\` de fin de renglón o comentarios en el medio? Un `||` no
 * es una tubería, salvo que su primer `|` vaya escapado (`a\\||((…`); un `|` va escapado con una cantidad impar de `\\`
 * delante. Mira cada `|`, también el que va entre comillas (de más, nunca de menos). Lo que sigue a cada posición se
 * saltea una sola vez y se recuerda: una regex con esos grupos tardaba n² con 64 KB de `|#` (miradas de Fable de T-990).
 */
function tuberiaACuenta(cmd) {
  const n = cmd.length;
  const finDelRenglon = new Int32Array(n + 1);
  finDelRenglon[n] = n;
  for (let k = n - 1; k >= 0; k -= 1) finDelRenglon[k] = cmd[k] === '\n' ? k : finDelRenglon[k + 1];
  const hasta = new Int32Array(n + 1).fill(-1);   // dónde termina lo salteable desde cada posición ya vista
  const blancos = (j) => {
    const vistas = [];
    let fin;
    for (;;) {
      if (hasta[j] >= 0) { fin = hasta[j]; break; }
      vistas.push(j);
      if (j < n && /\s/.test(cmd[j])) j += 1;
      else if (cmd[j] === '\\' && cmd[j + 1] === '\n') j += 2;
      else if (cmd[j] === '#') j = finDelRenglon[j];
      else { fin = j; break; }
    }
    for (const v of vistas) hasta[v] = fin;
    return fin;
  };
  const escapado = (k) => escapadoEn(cmd, k);
  for (let i = 0; i < n; i += 1) {
    if (cmd[i] !== '|' || escapado(i) || cmd[i + 1] === '|') continue;
    if (i > 0 && cmd[i - 1] === '|' && !escapado(i - 1)) continue;   // la segunda mitad de un `||`
    let j = i + 1;
    while (cmd[j] === '\\' && cmd[j + 1] === '\n') j += 2;
    if (cmd[j] === '&') j += 1;
    j = blancos(j);
    if (cmd[j] === '(' && cmd[j + 1] === '(') return true;
  }
  return false;
}

/**
 * El comando como lo miran los patrones de texto de abajo. Sin el texto de los heredocs con comillas, que bash nunca
 * corre: el cuerpo de un pedido escrito con `--body "$(cat <<'EOF' … EOF)"` es prosa, y una comilla invertida seguida de
 * un punto no es el `.` que corre otro archivo (T-2316). Un cuerpo que se le da a un shell (`cat <<'EOF' | bash`) se
 * queda. Uno por cada lectura de los heredocs, y frena si cualquiera frena. Con un heredoc sin comillas en cualquiera de
 * las dos lecturas, uno que no está en una de las formas de `cuerpoSoloTexto`, o si no se pudo leer, el texto entero,
 * como siempre.
 */
/**
 * Si el cuerpo del heredoc `h` es sólo texto, por LISTA CERRADA: el argumento de un comando de pedidos o de un commit
 * (`--body "$(cat <<'EOF'`, `commit -m "$(cat <<'EOF'`), el cuerpo que se lee con `--body-file -`, o un `cat`
 * que lo guarda en un archivo. Una lista de shells deja fugas (un `!`, un `if`, una redirección o `$'.'` delante, un
 * `cat` redefinido): todo lo que no es una de estas formas, escrita entera en su comando, se mira entero.
 */
const SIN_ORDENES = String.raw`(?:[^;&|\x60(){}<>!$]|\$(?!\())*`;
const VERBOS_DE_TEXTO = String.raw`gh\s+(?:pr|issue)\s+(?:create|edit|comment|review|close)\b`;
const SOLO_TEXTO = new RegExp(String.raw`^\s*(?:(?:${VERBOS_DE_TEXTO}|git\s+(?:commit|tag|notes)\b)${SIN_ORDENES}\$\(\s*cat\s*`
  + String.raw`|${VERBOS_DE_TEXTO}${SIN_ORDENES}(?:--body-file|-F)[\s=]+-\s*|cat\s*>>?\s*[^\s;&|<>()\x60$]+\s*)$`);
// cualquier función, alias o camino de programas nuevo, fuera de los cuerpos y sin comillas ni barras (`ca''t() {`,
// `\cat() {`): PATH nombrado de cualquier forma (`printf -v PATH`, `read PATH`, `for PATH in`), hash, y un archivo
// cargado o un texto evaluado, que pueden definir funciones
const REDEFINE = /\(\s*\)|\bfunction\s|\balias\b|\bPATH\b|\bhash\b|\benable\b|\bBASH_ENV\b|\bENV=|\beval\b|(?:^|[;&|({]\s*|\n\s*)(?:source|\.)\s/;
function cuerpoSoloTexto(cmd, h) {
  if (REDEFINE.test(SP.sinHeredocs(cmd).replace(/["'\\]/g, ''))) return false;
  // sin lo de adentro de los textos que no corren nada (un título con paréntesis), y después sin comillas ni barras
  const delante = cmd.slice(cmd.lastIndexOf('\n', h.indice - 1) + 1, h.indice).replace(/(?<!\$)'[^']*'|"[^"$\x60\\]*"/g, '""')
    .replace(/\$(?=['"])/g, '').replace(/["'\\]/g, '');
  return SOLO_TEXTO.test(delante.split(/&&|\|\||;/).pop()) && /^[\s)]*$/.test(h.resto || '');
}
function textosQueSeMiran(cmd) {
  if (!cmd.includes('<<')) return [cmd];
  try {
    return ['operador', 'comillas'].map((lectura) => SP.conLectura(lectura, () => {
      for (const h of SP.heredocs(cmd)) {
        if (!h.comillas) throw new Error('un heredoc sin comillas');
        if (!cuerpoSoloTexto(cmd, h)) throw new Error('un heredoc que puede correr');
      }
      return SP.sinHeredocs(cmd, { salvoShell: true });
    }));
  } catch (_) { return [cmd]; }
}

/**
 * Si un heredoc cuyo texto nombra un `gh` y un merge corre en un shell que el lector de `gh` no sigue: uno escrito en su
 * renglón, antes o después del heredoc, también adentro de un `>(…)` (`cat <<'EOF' | tee >(bash)`). Un shell es todo
 * nombre que termina en `sh` (`ash`, `rbash`, `posh`, también `ssh`, que corre el cuerpo en otra máquina) y busybox: uno
 * de más sólo hace mirar el texto entero. Si no se pudo leer y nombra un `gh`, frena (T-2344).
 */
const UN_SHELL = /^\s*(?:(?:sudo|env|nohup|exec|command|builtin|time|nice|stdbuf|timeout\s+\S+|[A-Za-z_]\w*=\S*)\s+(?:-\S+\s+)*)*(?:\S*\/)?(?:[\w.+-]*sh|busybox|eval|source|\.)(?:\s|$)/;
function mergeEnUnCuerpoQueCorre(cmd) {
  if (!cmd.includes('<<')) return false;
  try {
    return ['operador', 'comillas'].some((lectura) => SP.conLectura(lectura, () => SP.heredocs(cmd).some((h) => {
      if (!/\bgh\b/.test(h.cuerpo || '') || !EN_TEXTO.test(h.cuerpo || '') || cuerpoSoloTexto(cmd, h)) return false;
      const renglon = `${cmd.slice(cmd.lastIndexOf('\n', h.indice - 1) + 1, h.indice)} ; ${h.resto || ''}`
        .replace(/["'\\]/g, '').replace(/[<>]\(([^()]*)\)/g, ' ; $1 ; ');
      return renglon.split(/\$\(|[<>]\(|[|;&(`{]/).some((tramo) => UN_SHELL.test(tramo));
    })));
  } catch (_) { return /\bgh\b/.test(cmd); }
}

// dos formas que se escriben como algo que corre la salida y no corren nada: el punto que es «esta carpeta» (`grep -r x .
// --include=*.js`, `--root . | head`: va detrás de un argumento y no trae un archivo detrás, como lo pide el `.` que corre
// uno), y `comm` o `diff` entre las salidas de dos `git` a la vista (`comm -12 <(git …) <(git …)`)
const CURRENT_FOLDER = /((?:\s--?[\w-]*|['"\w*])[ \t]+)\.(?=[ \t]+(?:(?!-p\b)--?[A-Za-z]|\d?>{1,2}[^\s;&|]+[ \t]*(?:[;&|)\n]|$)|\d?>&\d[ \t]*(?:[;&|)\n]|$)|[;&|)])|[ \t]*(?:\n|$))/g;
const GIT_OUTPUT = String.raw`<\(\s*git\s[^()\x60;&]*\)`;
const COMPARES_OUTPUTS = new RegExp(String.raw`(?:^|[;&|(\n][ \t]*|\bdo[ \t]+)(?:comm|diff)(?:[ \t]+-[\w-]+)*[ \t]+${GIT_OUTPUT}[ \t]+${GIT_OUTPUT}`, 'g');

/**
 * ¿Cada `gh` del comando sólo lee y muestra en pantalla? Uno de lectura escrito suelto al principio o al final no está en
 * un grupo ni en un bucle, y sin tubería, archivo ni sustitución nadie recibe su salida: las tuberías del resto son de
 * otros programas, y sólo cuentan si dan a una terminal. Con otro `gh` en el medio, un heredoc o un `exec` (que cambia
 * adónde va la salida de lo que sigue), no se sabe.
 */
const PLAIN_WORD = String.raw`(?:'[^']*'|"(?:[^"$\x60\\]|\$\w)*"|\$\w+\b|[^\s;|&<>(){}$\x60'"\\#])+`;
const PLAIN_READ = String.raw`gh[ \t]+(?:pr[ \t]+(?:view|list|checks|status|diff)|run[ \t]+(?:view|list))(?:[ \t]+${PLAIN_WORD})*(?:[ \t]+2>(?:/dev/null|&1))?[ \t]*`;
const READS_AT_START = new RegExp(String.raw`^\s*(?:${PLAIN_READ}(?:;|&&|\n|$)\s*)+`);
const READS_AT_END = new RegExp(String.raw`(?:[;\n]|&&)[ \t]*${PLAIN_READ}(?:\n\s*)?$`);
function outputGoesNowhere(cmd) {
  if (/<<|\bexec\b/.test(cmd)) return false;
  let rest = cmd.replace(READS_AT_START, '');
  for (let before = null; before !== rest;) { before = rest; rest = rest.replace(READS_AT_END, ''); }
  return rest !== cmd && !/gh/i.test(rest);
}

/** `salidaAOtroPrograma` sobre el texto tal cual lo recibe. */
function salidaAOtroProgramaEnElTexto(cmd) {
  for (const texto of textosQueSeMiran(cmd)) {
    // la salida corrida sin tubería a la vista: una sustitución de proceso (`> >(bash)`, `bash <(…)`), `eval`, `source`,
    // `sh -c` (revisión de Fable de T-922). Mirado en el texto entero salvo la prosa de arriba: de más, nunca de menos
    const runs = texto.replace(CURRENT_FOLDER, '$1./').replace(COMPARES_OUTPUTS, (w) => w.replace(/<\(/g, '('));
    if (/[<>]\(|(?:^|[\s;&|(`])(?:eval|source|\.)\s|\b(?:ba|z|da|k)?sh\s+(?:-\w+\s+)*-\w*c\b/.test(runs)) return true;
    // un lector de la lista que el mismo comando cambia por otra cosa: una función o un alias con su nombre (`cat() {
    // bash; }`, `alias cat=bash`), o el PATH donde se busca (T-990). En el mismo texto: de más, nunca de menos
    if (LECTOR_REDEFINIDO.test(texto)) return true;
    // lo que recibe la tubería empieza con `((`: bash lo prueba como cuenta y, si no lo es, lo corre como dos subshells
    // (`| ((cat /dev/null); bash)`). El lector común lo lee como cuenta; main lo frenaba por el `(`, y así sigue
    // (revisión de Fable de T-990). Entre la tubería y el `((` puede haber blancos, una `\` al final del renglón o un
    // comentario (pase adversarial de T-990); un `||` no es una tubería, salvo que su primer `|` vaya escapado (`a\||((…`)
    if (tuberiaACuenta(texto)) return true;
    // un blanco o un operador escapado delante de un `#` (`: a\ #; … | bash`, `a\;#`): el `#` no abre un comentario, y el
    // lector común lo toma por uno y no ve lo que sigue en el renglón. Hasta que el lector lo lea bien, frena (revisión y
    // novena mirada de Fable de T-990). Lo mismo con un blanco que bash toma por letra (un salto de página, U+00A0,
    // U+2028): el lector lo toma por blanco (décima mirada)
    if (/\\[\s;&|()]#|[^\S \t\n]#/.test(texto)) return true;
  }
  // un `<<` que una lectura toma por heredoc y la otra no (`: '<<EOF'`, `x=$((1<<EOF))`): los renglones de abajo pueden
  // ser comandos o cuerpo. Se juzgan siempre las dos lecturas: que terminen en el mismo lugar no dice que lean lo mismo
  // (una `\` al final del renglón del `<<`; revisión de Fable de U1c)
  return ['operador', 'comillas'].some((lectura) => SP.conLectura(lectura, () => salidaAOtroProgramaCon(cmd)));
}

/**
 * `salidaAOtroPrograma` con la lectura de heredocs en curso. Cada etapa que recibe una tubería (`etapasPorTuberia` del
 * lector común, también la que no es un comando simple) tiene que empezar por su programa: la primera palabra escrita
 * es un lector de la lista, sin nada delante. Una redirección (`| 2>"$(bash)" cat`, `| <<EOF cat`), una asignación
 * (`| PATH=/tmp/e jq .`, `| A[$(bash)]=1 cat`), un grupo o una palabra reservada (`| { …; }`, `| for …`, `| case …`)
 * delante del programa frena (pase adversarial y revisión de Fable de U1c).
 */
function salidaAOtroProgramaCon(cmd) {
  let l;
  try { l = SP.leerComando(cmd, { cwd: null }); } catch (_) { return true; }   // lo que no se pudo leer no se dio por leído
  // el tapón del `((` también sin los cuerpos de los heredocs, con la lectura en curso: un cuerpo entre el `|` y el `((`
  // lo esconde en el texto crudo, y el lector lo saca (quinta mirada de Fable de T-990)
  try {
    const sinCuerpos = SP.sinHeredocs(cmd);
    if (tuberiaACuenta(sinCuerpos)) return true;
    // una tubería al final de un renglón, fuera de comillas y de los cuerpos: entre ella y lo que la recibe puede ir el
    // cuerpo de un heredoc que el lector cierra antes que bash (un renglón con la marca y blancos a los costados), y la
    // etapa que ve es otra. Main la frenaba siempre (tras el `|` venía un salto); así sigue. Se llama también con los
    // renglones partidos juntos (sexta a octava mirada de Fable de T-990)
    const fuera = SP.posicionesFueraDeComillas(sinCuerpos);
    const alFinal = /\|&?[ \t]*(?:#[^\n]*)?\n/g;
    for (let m = alFinal.exec(sinCuerpos); m; m = alFinal.exec(sinCuerpos)) {
      const k = m.index;
      const otraMitad = sinCuerpos[k - 1] === '|' && !escapadoEn(sinCuerpos, k - 1);   // la segunda mitad de un `||`
      if (fuera(k) && !fuera.esComentario(k) && !otraMitad && sinCuerpos[k + 1] !== '|') return true;
    }
  } catch (_) { return true; }
  // un comando que no se pudo partir o que va más hondo de lo que el lector sigue: puede tener tuberías que no se vieron
  if (l.dudas.some((d) => /no se pudo partir|niveles de comandos/.test(d))) return true;
  // algo corre un texto o un programa que no se ve: puede ser la salida del `gh` (T-990)
  if (l.dudas.some((d) => DUDA_QUE_CORRE.test(d))) return true;
  // un comando que recibe y no tiene su etapa: el lector no la entregó, y no se da por leída
  if (l.comandos.some((c) => c.porTuberia) && !(l.etapasPorTuberia || []).length) return true;
  const shown = outputGoesNowhere(cmd);
  return (l.etapasPorTuberia || []).some((e) => {
    if (shown) return UN_SHELL.test(String(e.texto || '').replace(/["'\\]/g, ''));
    let items;
    try { items = SP.lexWords(String(e.texto || '')); } catch (_) { return true; }
    const primera = items[0];
    if (!primera || primera.type !== 'word') return true;
    const prog = String(primera.raw);
    if (!/^[A-Za-z0-9_./-]+$/.test(prog)) return true;
    if (!LECTORES_DE_SALIDA.has(nombreDe(prog)) && !filtroQueSoloLee(items)) return true;
    // una sustitución en una redirección de la misma etapa (`| cat >$(sh)`) corre con la misma entrada
    return items.some((it, k) => it.type === 'redir' && items[k + 1] && /\$\(|`/.test(String(items[k + 1].raw)));
  });
}

/** ¿El comando trae sus pedidos enteros a la vista? (la ventana de permiso no firma lo escondido) */
const aLaVista = (comando) => { const l = leer(comando); return l.length > 0 && l.every((x) => !x.ilegible); };

/** Una cuenta para comparar: en minúsculas, y un bot como `app/<nombre>` aunque se escriba `<nombre>[bot]`. */
const cuentaComparable = (x) => { const t = String(x).trim().toLowerCase(); const b = /^(.+)\[bot\]$/.exec(t); return b ? `app/${b[1]}` : t; };

/**
 * Las cuentas del equipo: `{ cuentas }` o `{ error }`. Las de `pull_requests.team_authors` del perfil; si el perfil no
 * las declara, la cuenta con la que el CLI está autenticado en esta máquina (la que abre los pedidos del equipo: un autor
 * de afuera nunca es ella). Si esa cuenta no se puede leer, no se sabe quién es del equipo.
 */
function cuentasDelEquipo({ home, env = process.env, arnes, cwd, run = spawnSync } = {}) {
  let c;
  try { c = require('./tycon-config.js').leerParaHook({ home, env, arnes }); } catch (e) { return { error: `no pude leer la configuración (${e.message})` }; }
  if (!c.ok) return { error: 'la configuración del arnés está rota' };
  const v = require('./tycon-config.js').valor(c.config, 'pull_requests.team_authors');
  if (Array.isArray(v)) return { cuentas: v.map(cuentaComparable) };
  const r = run('gh', ['api', 'user', '--jq', '.login'], { cwd, encoding: 'utf8', timeout: TIEMPO_GH_MS, windowsHide: true, env: { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } });
  const yo = r && !r.error && r.status === 0 ? String(r.stdout || '').trim() : '';
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(yo) || yo === 'null') return { error: 'el perfil no dice quiénes son del equipo y no pude leer con qué cuenta está autenticado el CLI de GitHub' };
  return { cuentas: [cuentaComparable(yo)] };
}

/** Lo que dice GitHub del pedido: `{ autor, numero, titulo, archivos, repo }` o `{ error }`. */
function datosDelPedido(p, { cwd, env = process.env, run = spawnSync } = {}) {
  const opciones = { cwd, encoding: 'utf8', timeout: TIEMPO_GH_MS, windowsHide: true, env: { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } };
  let args;
  if (p.id) {
    args = ['api', 'graphql', '-f', 'query=query($id:ID!){node(id:$id){... on PullRequest{number title changedFiles author{__typename login} repository{nameWithOwner}}}}', '-f', `id=${p.id}`];
  } else {
    args = ['pr', 'view', String(p.numero), '--json', 'number,title,changedFiles,author,url', ...(p.repo ? ['-R', p.repo] : [])];
  }
  const r = run('gh', args, { ...opciones, windowsHide: true });
  if (r.error || r.status !== 0) {
    const porque = r.error ? (r.error.code === 'ETIMEDOUT' ? 'no contestó a tiempo' : r.error.code || r.error.message) : String(r.stderr || '').trim().split('\n')[0] || `salió ${r.status}`;
    return { error: `no pude preguntarle a GitHub de quién es el pedido (${String(porque).slice(0, 160)})` };
  }
  let j;
  try { j = JSON.parse(r.stdout); } catch (_) { return { error: 'GitHub contestó algo que no se lee' }; }
  const d = p.id ? j && j.data && j.data.node : j;
  if (!d || !Number.isInteger(d.number) || !d.author || typeof d.author.login !== 'string') return { error: 'GitHub no dijo de quién es el pedido' };
  // `gh pr view` nombra a un bot `app/<nombre>`; GraphQL lo dice por su tipo
  const autor = d.author.__typename === 'Bot' && !d.author.login.startsWith('app/') ? `app/${d.author.login}` : d.author.login;
  // sin repo nombrado, el de la dirección del pedido: el mismo que mira la lista de archivos
  const deLaDireccion = typeof d.url === 'string' ? (/^https?:\/\/[^/]+\/([^/\s]+\/[^/\s]+)\/pull\/\d+\/?$/.exec(d.url) || [])[1] || null : null;
  return { autor, numero: d.number, titulo: String(d.title || ''), archivos: Number.isInteger(d.changedFiles) ? d.changedFiles : null, repo: p.repo || (d.repository && d.repository.nameWithOwner) || deLaDireccion };
}

/**
 * Los archivos del pedido, de todas las páginas de la lista de la API, con el nombre de antes de un archivo movido (así
 * se ve un workflow o una constancia que sale de su carpeta): `{ rutas, cuenta }` o `{ error }`. Sin repo nombrado, la API
 * lo toma de la carpeta donde corre el merge.
 */
function archivosDelPedido(d, { cwd, env = process.env, run = spawnSync } = {}) {
  if (d.repo && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(d.repo)) return { error: 'el repo del pedido no tiene forma de repo' };
  const destino = `repos/${d.repo || '{owner}/{repo}'}/pulls/${d.numero}/files?per_page=100`;
  const opciones = { cwd, encoding: 'utf8', timeout: TIEMPO_GH_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } };
  const r = run('gh', ['api', '--paginate', destino, '--jq', '.[] | [.filename, (.previous_filename // "")] | @tsv'], { ...opciones, windowsHide: true });
  if (r.error || r.status !== 0) return { error: 'no pude leer la lista de archivos del pedido' };
  const rutas = [];
  let cuenta = 0;
  for (const linea of String(r.stdout || '').split('\n')) {
    if (!linea.trim()) continue;
    cuenta += 1;
    for (const x of linea.split('\t')) if (x) rutas.push(x);
  }
  return { rutas, cuenta };
}

/**
 * Lo que cuidan los controles, del inventario: `{ prefijos, exactos }` (la carpeta de cada workflow y los archivos y
 * carpetas de constancias) o `{ error }`.
 */
function lugaresCuidados(arnes) {
  let inv;
  try { inv = JSON.parse(fs.readFileSync(path.join(arnes || path.join(__dirname, '..', '..'), 'scripts', 'ci', 'controls-from-base.json'), 'utf8')); }
  catch (e) { return { error: `no pude leer el inventario de los controles (${(e && e.code) || 'ilegible'})` }; }
  const prefijos = new Set();
  const exactos = new Set();
  for (const w of Array.isArray(inv.workflows) ? inv.workflows : []) {
    if (w && typeof w.path === 'string' && w.path.includes('/')) prefijos.add(`${path.posix.dirname(w.path)}/`);
  }
  for (const a of Array.isArray(inv.approvals) ? inv.approvals : []) {
    if (typeof a !== 'string' || !a) continue;
    if (a.endsWith('/')) prefijos.add(a); else exactos.add(a);
  }
  if (!prefijos.size && !exactos.size) return { error: 'el inventario de los controles no declara workflows ni constancias' };
  return { prefijos: [...prefijos], exactos: [...exactos] };
}

const CAMINO = 'Se reabre en una rama del repo, con sus commits, y la firma del dueño va ahí';

/** El motivo para frenar un pedido de afuera por lo que toca (`a`: lo que devolvió archivosDelPedido), o null. */
function tocaLoCuidado(d, a, lugares) {
  if (a.error) return `${detalleDe(d)}: ${a.error}, y un pedido de afuera que toca un workflow o una constancia no se encola. ${CAMINO}, o volvé a probar`;
  if (d.archivos === null || a.cuenta < d.archivos) {
    return `${detalleDe(d)}: no pude ver todos sus archivos, y un pedido de afuera que toca un workflow o una constancia no se encola. ${CAMINO}`;
  }
  // la carpeta misma, sin la barra (un archivo o un enlace en su lugar), también cuenta
  const tocadas = a.rutas.filter((r) => lugares.exactos.includes(r) || lugares.prefijos.some((p) => r.startsWith(p) || r === p.slice(0, -1)));
  if (!tocadas.length) return null;
  const lista = tocadas.slice(0, 5).map((r) => r.replace(/[^\w./@-]/g, '?').slice(0, 120)).join(', ');
  return `${detalleDe(d)}, toca ${lista}${tocadas.length > 5 ? ` y ${tocadas.length - 5} más` : ''}: un pedido de afuera que cambia un workflow o una constancia no se encola ni se mergea, ni con firma (en su CI corre su propio workflow). ${CAMINO}`;
}

/** El renglón que ve el dueño: el autor, el número, el título y cuántos archivos toca. */
function detalleDe(d) {
  // el título lo escribe quien abrió el pedido: sin caracteres de control (un ESC movería la terminal)
  const titulo = d.titulo.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return `el pedido ${d.repo ? `${d.repo}#` : '#'}${d.numero} de ${d.autor}, que no es del equipo: «${titulo}», ${d.archivos === null ? 'archivos sin contar' : `${d.archivos} archivo${d.archivos === 1 ? '' : 's'}`}`;
}

/**
 * Lo que decide el freno: null (no hay forma, o todos los pedidos son del equipo), `{ frena }` o `{ firmas: [detalle] }`.
 */
function decidir(comando, { cwd, home, env = process.env, arnes, run } = {}) {
  const pedidos = leer(comando);
  if (!pedidos.length) return null;
  const ilegible = pedidos.find((x) => x.ilegible);
  if (ilegible) return { frena: ilegible.ilegible };
  // cambiar de cuenta en la misma línea: el freno miró con la cuenta de antes, y el merge corre con otra (la cuenta
  // activa también decide quién es del equipo cuando el perfil no trae la lista)
  if (CAMBIA_CUENTA.test(String(comando))) return { frena: 'el comando cambia la cuenta de GitHub en la misma línea que el merge: cambiala en otra llamada, antes' };
  const eq = cuentasDelEquipo({ home, env, arnes, cwd, run });
  if (eq.error) return { frena: `${eq.error}: no sé quién es del equipo` };
  const firmas = [];
  for (const p of pedidos) {
    // con el repo nombrado (`-R`, la dirección del pedido) la carpeta no decide; sin él, el merge va al repo de la
    // carpeta donde termina la línea, no al de la sesión
    let desde = cwd;
    if (!p.repo && p.cds && p.cds.length) {
      const l = carpetaDe(p.cds, { cwd, home, env, comando });
      if (l.frena) return { frena: l.frena };
      desde = l.dir;
    }
    const d = datosDelPedido(p, { cwd: desde, env, run });
    if (d.error) return { frena: d.error };
    if (eq.cuentas.includes(cuentaComparable(d.autor))) continue;
    const lugares = lugaresCuidados(arnes);
    if (lugares.error) return { frena: `${lugares.error}: no sé si el pedido de afuera toca un workflow o una constancia` };
    const toca = tocaLoCuidado(d, archivosDelPedido(d, { cwd: desde, env, run }), lugares);
    if (toca) return { frena: toca };
    firmas.push(detalleDe(d));
  }
  return firmas.length ? { firmas } : null;
}

// `tuberiaACuenta` sale sólo para su prueba de velocidad
module.exports = { FIRMA, leer, aLaVista, cuentaComparable, cuentasDelEquipo, datosDelPedido, archivosDelPedido, detalleDe, decidir, tuberiaACuenta };

if (require.main === module) {
  const fs = require('fs');
  let evento;
  try { evento = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '') || '{}'); } catch (e) {
    process.stdout.write(`frena=no pude leer el evento del gancho (${e.message})\n`);
    process.exit(0);
  }
  const comando = evento && evento.tool_input && typeof evento.tool_input.command === 'string' ? evento.tool_input.command : '';
  let r;
  try { r = decidir(comando, { cwd: evento.cwd && path.isAbsolute(String(evento.cwd)) ? evento.cwd : process.cwd() }); } catch (e) { r = { frena: `el freno se cayó (${e.message})` }; }
  const una = (t) => String(t).replace(/[\r\n]+/g, ' ');
  if (r && r.frena) process.stdout.write(`frena=${una(r.frena)}\n`);
  else if (r && r.firmas) for (const f of r.firmas) process.stdout.write(`firma=${una(f)}\n`);
  process.exit(0);
}
