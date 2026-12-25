#!/usr/bin/env node
/**
 * prod-access-guard.js — toda consulta a una base de PRODUCCIÓN pasa por la puerta, y la puerta
 * abre un cuadro de aprobación. Todo otro camino se PROHÍBE (no se pregunta: se frena).
 *
 * EL INCIDENTE QUE LO MOTIVA (2026-09-15, sesión sobre un producto del equipo — guides/maintaining/incident-log.md#produccion-sin-permiso-2026-09-15): se autorizó leer producción para
 * replicar un caso a staging; terminada esa tarea, en el turno siguiente el asistente corrió ~9
 * consultas más contra producción sin pedir permiso y abrió una regla de firewall que quedó viva.
 * La regla («cada sentencia se aprueba») ya existía escrita en la memoria del asistente y no
 * alcanzó: un control que hay que acordarse de invocar es un control que no corre.
 *
 * DÓNDE VIVE: en la configuración administrada (`/Library/Application Support/ClaudeCode/
 * managed-settings.d/tycon-production.json`), de root, con matcher `Bash|Monitor|PowerShell`. Es lo
 * único que la Task 0 vio resistir a la herramienta Monitor, a `disableAllHooks` (por archivo, por
 * bandera y a mitad de sesión) y a otra sesión lanzada con `--setting-sources project`.
 *
 * NO TIENE ESCAPE (AC 13). Ni `TYCON_SAFETY_OFF=1`, ni `TYCON_PROD_GUARD=0`, ni ninguna variable.
 * Se apaga con `sudo`, borrando la configuración administrada: es una acción de una persona.
 *
 * FALLA CERRADO (AC 14): si el texto crudo nombra algo de bases y el hook no puede decidir
 * —excepción, JSON ilegible, su propio reloj vencido—, sale 2 y lo anota. Con cualquier otro
 * comando deja pasar. El reloj propio vence ANTES que el `timeout` del registro, porque un
 * `timeout` vencido DEJA PASAR el comando (medido en la Task 0b: 8 s con `timeout: 3` → corrió).
 * Y como no toda capa mira el reloj, el juicio de lo que menciona algo protegido corre vigilado en
 * otro proceso, y con el reloj vencido no se deja pasar lo que lo menciona (T-1071: `juzgarVigilado`).
 *
 * Salida: 2 = frena (motivo por stderr) · 0 y sin salida = deja pasar.
 */
'use strict';

const RELOJ_MS = 5000;                    // el lanzador de /opt lo corta a los 14 s (node-shim.sh)
// La segunda lectura de los heredocs (S247e): cuando un `<<` puede ser texto (adentro de una comilla, de un comentario
// o del cuerpo de otro heredoc), el freno juzga el comando dos veces, una con cada lectura, y frena si una frena. La
// segunda la juzga este mismo archivo en un proceso aparte, con esta marca en sus argumentos (la configuración que lo
// registra no la lleva, y el asistente no le agrega argumentos al gancho). Ese proceso no anota los «pasó»: los anota
// la primera lectura, una sola vez.
const SEGUNDA_LECTURA = process.argv.includes('--quote-reading');
// lo que puede tardar la segunda lectura: con el reloj propio de la primera (que vuelve a empezar después) entra en
// los 10 s del registro
const TOPE_SEGUNDA_MS = 3000;

// 🔴 Las costuras de prueba (TYCON_PROD_ROOT, TYCON_PROD_SESSION_SINCE) existen SÓLO
// donde el freno NO está instalado. En una máquina con /opt/tycon, ninguna variable cambia nada: una
// sesión hija lanzada por el asistente con TYCON_PROD_ROOT=<raíz falsa> apagaba el freno entero, y
// una costura de falla salteaba el análisis (revisores, 2026-09-15). Es la misma regla que ya
// tenían la puerta y el aviso; acá faltaba.
// «Instalado» lo decide LA COPIA QUE CORRE, no la máquina (T-1129). La configuración administrada corre siempre
// /opt/tycon/hooks/prod-access-guard.js (lo nombra fijo node-shim.sh, de root, que no acepta otra raíz con el freno
// instalado): esa copia no honra ninguna costura. La copia de un clon sí, aunque la máquina tenga /opt/tycon: así su
// suite corre entera en una máquina con el freno instalado. Ante cualquier duda, la copia cuenta como instalada.
const INSTALADO = (() => {
  const fs = require('fs');
  // la copia de /opt/tycon es instalada aunque mirar la carpeta falle
  if (__filename.startsWith('/opt/tycon/')) return true;
  try { if (!fs.statSync('/opt/tycon').isDirectory()) return false; } catch { return false; }
  try {
    const raiz = `${fs.realpathSync('/opt/tycon')}/`;
    return fs.realpathSync(__filename).startsWith(raiz);
  } catch { return true; }
})();
const costura = (nombre) => (INSTALADO ? undefined : process.env[nombre]);
let t0 = Date.now();
// `seVencio`: alguna capa vio el reloj vencido, aunque después siguió con una lectura gruesa. Al dejar pasar se mira
// (`antesDePasar`): con el reloj vencido y algo protegido mencionado, el freno no decidió, y frena.
let seVencio = false;
const vencido = () => { const v = Date.now() - t0 > RELOJ_MS; if (v) seVencio = true; return v; };
// `quedoSinJuzgar`: con el reloj vencido, una capa dejó de verdad algo sin leer (una palabra que sólo se lee entera con
// los valores de sus variables, el cuerpo de una función, los otros valores de una variable, los comandos que arma un
// `parallel`). Es más que `seVencio`: mirar el reloj vencido no deja nada sin leer si lo que quedaba ya estaba leído. Lo
// que quedó sin leer puede armar cualquier nombre por partes, así que al dejar pasar (`antesDePasar`) frena aunque el
// comando no mencione nada protegido. Un comando corto que se leyó entero no la prende, aunque la máquina vaya lenta.
// Frena en el acto: seguir leyendo no cambia el veredicto (toda salida que deja pasar mira antes `antesDePasar`) y
// sólo atrasa la respuesta, que ya va pasada de su reloj.
let quedoSinJuzgar = null;
let cmdEnJuicio = '';
const sinJuzgar = (que) => { if (!quedoSinJuzgar) quedoSinJuzgar = que; antesDePasar(cmdEnJuicio); };
// `seRindio`: la lectura de las escrituras agotó su presupuesto de expansiones y siguió con una lectura gruesa, que sólo
// frena lo que cae en una carpeta protegida o es un comodín. Con `rm -rf .tycon` detrás de `a{0..3000}` y mil palabras,
// eso dejaba pasar. Es el motivo, para el cartel; al dejar pasar cuenta igual que el reloj vencido (`antesDePasar`).
// Una palabra que el freno no sabe leer NO cuenta acá: la juzga ella misma (frena si cae en lo protegido) y, fuera de lo
// protegido, «no sé» no frena a propósito (8.14, T24 de prod-access-guard.test.sh).
let seRindio = null;
// ¿La palabra tiene un corchete que encierra una llave, fuera de las comillas? (`z[x{a],/a]}`: el lector cierra el
// corchete y bash abre antes la llave). Una llave con comillas o con barra no se abre, y `${…}` y `$(…)` no son llaves:
// `sed 's/[{}]//g'`, un JSON entre comillas y `[${i}]` no cuentan. El corchete cierra como en `expandWord`: en el primer
// `]` después de un `!` o `^` y de un `]` pegados a la apertura. En una pasada: con miles de `[` sin cerrar, una
// expresión regular con dos tramos libres tardaba 6 s.
const llaveEnCorchete = (w) => {
  if (!w.includes('[') || !/[{}]/.test(w)) return false;
  const n = w.length;
  const abiertas = [];                              // los `[` fuera de comillas
  const llaves = new Uint32Array(n + 1);            // cuántas llaves fuera de comillas hay antes de cada posición
  // lo que está abierto en cada posición, de afuera hacia adentro: una comilla, `${…}`, `$(…)` o la comilla invertida. Un
  // `}` citado adentro de `${x#'}'}` no lo cierra. Sin nada abierto, el `[` y las llaves son los de la palabra
  const pila = [];
  const CIERRA = { "'": "'", "$'": "'", '"': '"', '\x60': '\x60', '${': '}', '$(': ')', '(': ')' };
  let cuenta = 0;
  for (let i = 0; i < n; i++) {
    llaves[i] = cuenta;
    const c = w[i];
    const en = pila[pila.length - 1];
    if (c === '\\' && en !== "'") { if (i + 1 < n) llaves[++i] = cuenta; continue; }
    if (en && c === CIERRA[en]) { pila.pop(); continue; }
    if (en === "'" || en === "$'" || en === '\x60') continue;
    if (c === '$' && (w[i + 1] === '{' || w[i + 1] === '(' || (w[i + 1] === "'" && en !== '"'))) { pila.push(c + w[i + 1]); llaves[++i] = cuenta; continue; }
    if (c === '"' || c === '\x60' || (c === "'" && en !== '"')) { pila.push(c); continue; }
    // un comentario adentro de `$(…)` llega hasta el fin del renglón: su comilla no abre nada
    if (c === '#' && (en === '$(' || en === '(') && /[\s(;&|]/.test(w[i - 1])) { while (i + 1 < n && w[i + 1] !== '\n') llaves[++i] = cuenta; continue; }
    if (c === '(' && (en === '$(' || en === '(')) { pila.push('('); continue; }
    if (en) continue;
    if (c === '[') abiertas.push(i);
    else if (c === '{' || c === '}') cuenta++;
  }
  llaves[n] = cuenta;
  let cierre = -1;
  for (const a of abiertas) {
    let k = a + 1;
    if (w[k] === '!' || w[k] === '^') k++;
    if (w[k] === ']') k++;
    if (cierre < k) cierre = w.indexOf(']', k);
    if (cierre < 0) return false;                   // sin un `]` más adelante, ningún corchete cierra
    if (llaves[cierre] > llaves[a]) return true;
  }
  return false;
};

// 🔴 El tope de afuera (T-1071). Lo que corre el freno no siempre mira el reloj: una expansión de llaves de 30 mil
// letras tardó 9-20 s en una sola llamada. El lanzador de /opt (node-shim.sh) lo corta a los 14 s y frena todo, pero el
// freno también corre sin ese lanzador (el registro de ganchos de Codex lo llama directo), y un freno cortado por el
// registro no sale 2: la herramienta deja pasar lo que no sale 2. Por eso, cuando el comando menciona algo protegido, el
// juicio corre en un proceso aparte (`--under-watch`) y este proceso lo vigila: si no contestó a los `TOPE_VIGILADO_MS`
// desde que arrancó el freno, frena con «no pudo decidir», con su motivo. Lo que no menciona nada protegido se juzga acá
// mismo, como siempre: sin el costo de otro proceso.
// lo que dice el cartel cuando el juicio no llegó a terminar
const REINTENTAR = 'Lo que el freno no juzgó se reintenta desde la sesión: no se lo pases a la persona para que lo corra en su terminal.';
const POR_LA_CARGA = [REINTENTAR, 'Suele ser la carga de la máquina: reintentá el mismo comando en un momento.'];
const VIGILADO = process.argv.includes('--under-watch');
const TOPE_VIGILADO_MS = 6000;            // debajo de los 14 s del lanzador (node-shim.sh)

let raw = '';
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', () => {
  try {
    if (SEGUNDA_LECTURA) require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js')).conLectura('comillas', () => decidir(raw));
    else if (VIGILADO || !juzgarVigilado(raw)) decidir(raw);
  } catch (e) { emergencia(raw, e); }
});
process.stdin.on('error', (e) => emergencia(raw, e));

// Clientes de base y la bandera con la que cada uno nombra el servidor. `sqlpackage` estaba en la
// lista y sólo se le miraba `-S`, que NO es su bandera: la suya es `/TargetServerName:` (pase
// adversarial 2026-09-15). Lo mismo `tsql` (FreeTDS, `-H`) y `mssql` (sql-cli, `-s`).
// Los diccionarios que se consultan con una palabra del comando no heredan de Object: `constructor` o `__proto__`
// escritos en un comando (o en una tabla de un heredoc) no son un cliente ni un intérprete (T-1184).
const CLIENTES = {
  sqlcmd: ['-S', '--server'], bcp: ['-S'], 'mssql-cli': ['-S', '--server'], sqlps: ['-S'], osql: ['-S'],
  tsql: ['-H', '-S'], mssql: ['-s', '--server'], usql: [], 'invoke-sqlcmd': ['-ServerInstance', '-serverinstance'],
  sqlpackage: ['/TargetServerName', '/tsn', '/SourceServerName', '/ssn'],
};
Object.setPrototypeOf(CLIENTES, null);
// Variables de entorno que los clientes leen cuando NO viene la bandera: `SQLCMDSERVER=<prod> sqlcmd -Q …`
// conecta a producción sin un solo `-S` (documentado, y reproducido en el pase adversarial).
const VARIABLES_SERVIDOR = ['SQLCMDSERVER', 'MSSQL_HOST', 'PGHOST', 'DBSERVER'];
// ── el texto crudo nombra algo de bases: eso decide si una falla propia frena o deja pasar ────
// 🔴 Se DERIVA de la misma lista de clientes que usa la detección. Eran dos listas escritas a mano y
// ya se habían separado: `tsql` y `sqlpackage` estaban en una y no en la otra, así que ante una falla
// propia —o con el intérprete de root adulterado— `tsql -S <prod>` pasaba (pase adversarial
// 2026-09-15). El lanzador (`node-shim.sh`) repite este criterio en bash; lo sostiene un caso de la
// suite que prueba CADA cliente de esta lista en los dos lados.
const ES_SHELL = new Set(['sh', 'bash', 'zsh', 'ksh', 'dash', 'eval']);
// ¿El heredoc alimenta a un shell? (`bash <<EOF`) — si alimenta a python, a un YAML o a `cat >`, no.
// Programas que EJECUTAN lo que les llega por el heredoc: los shells, `xargs` (arma comandos con cada
// línea) y `ssh` (un shell remoto). Se buscan como TOKEN ENTERO de la línea del `<<` —programa o
// argumento: `sudo bash`, `ssh host bash`, `docker exec -i c sh`, `cat <<EOF | bash`— y lo decide
// `heredocAlimentaShell`, abajo. `source`, `.` y `eval` cuentan SÓLO en posición de programa: como
// argumento no ejecutan nada (`git add .` en la misma línea no vuelve shell al cuerpo).
// 🔴 Antes era un regex `\b(?:sh|bash|…)\b` sobre los 60 caracteres previos al `<<`, y `\bsh\b`
// matcheaba la EXTENSIÓN `.sh` del archivo destino: `cat > scripts/tests/x.test.sh <<'FIN'` se leía
// como «heredoc que alimenta a un shell», y el cuerpo —el CONTENIDO del archivo, con sus `mkdir`,
// `chmod` y `rm` sobre la carpeta del estado de la casa de una prueba— se juzgaba como escrituras de
// este comando. Dos falsos positivos en vivo el 2026-09-16 (y `docs/bash-tips.md` caía igual).
const CONSUME_COMO_SHELL = new Set(['sh', 'bash', 'zsh', 'ksh', 'dash', 'xargs', 'gxargs', 'ssh']);
const CONSUME_COMO_SHELL_SI_ES_PROGRAMA = new Set(['source', '.', 'eval']);
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CRUDO = new RegExp('(' + [
  ...Object.keys(CLIENTES).map((c) => `\\b${escRe(c)}\\b`),
  ...VARIABLES_SERVIDOR.map((v) => `\\b${v}\\s*=`),
  // `(?<![A-Za-z0-9_])`: una cadena de conexión dice `;Server=…`, pero `SQL_SERVER=algo make build`
  // es una variable de shell cualquiera y no nombra ninguna base (caso T4h de la suite).
  '(?<![A-Za-z0-9_])Server\\s*=', 'Data\\s+Source\\s*=', '\\bAddr(?:ess)?\\s*=', 'Network\\s+Address\\s*=',
  '\\baz\\s+sql\\b', 'Microsoft\\.Sql\\/servers', '(?:jdbc:)?(?:sqlserver|mssql|tds):\\/\\/',
  // el catálogo con sus dos nombres (los productos lo migran aparte); el índice y la memoria, sólo con el nuevo
  'tycon-prod-sql', '\\.tycon\\/production\\.json', 'production-(?:index|memory)\\.json',
  '\\.tycon\\/produccion\\.json',
  'security\\s+(?:-i\\b|find-|dump-keychain|export|[a-z-]*generic-password)',
].join('|') + ')', 'i');

// El borrado en Azure tiene su propio criterio crudo: no se suma a CRUDO, que está fijado por la T27 de
// prod-access-guard.test.sh porque decide la red de lo opaco y lo que measure-guard cuenta. Éste decide sólo la caída del
// freno y el tope de 32 KB. Su copia en bash es `nombra_borrado()` de node-shim.sh; la T18 de
// prod-guard-azure-delete.test.sh compara los dos. Es una función y no una expresión regular: con dos tramos libres la
// expresión retrocedía sin fin en un texto largo, justo en el camino de más de 32 KB. Corre también sobre el JSON crudo del
// evento, donde un salto de línea es el texto `\n`: por eso `\n` y `\r` escritos cortan el tramo y `\t` separa palabras.
const REMOVE_AZ_RE = /Remove-Az(?:ResourceGroup|ResourceLock|Resource|SqlServer|SqlDatabase)(?![A-Za-z0-9_])/i;
/**
 * Un `Invoke-AzRestMethod` que borra (`-Method DELETE`, o un método en una variable) o que arma el pedido con `@args`.
 * Dice lo mismo que `/Invoke-AzRestMethod\b.*?\s-M[a-z]*[\s:=]*\\?["']?(?:delete\b|\$)|Invoke-AzRestMethod\b[^;|&]*\s@[A-Za-z_]/i`
 * sin probar desde cada aparición, que crecía con el cuadrado del largo: alcanza con la primera de cada tramo, porque
 * desde ella se ve todo lo que verían las siguientes. En el primer caso el tramo termina en un salto de línea (el `.*?`
 * no lo cruza), pero la cola puede empezar en ese mismo salto y seguir después (su `\s` y su `[\s:=]*` sí lo cruzan); en
 * el segundo, el tramo termina en `;`, `|` o `&`, que la cola no tiene. Sin bibliotecas: la usa el criterio de emergencia.
 */
function invocaBorradoRest(texto) {
  const s = String(texto);
  const finDeLinea = (k) => { const c = s.charCodeAt(k); return c === 10 || c === 13 || c === 0x2028 || c === 0x2029; };
  const aparicion = /Invoke-AzRestMethod\b/gi;
  const cola = /\s-M[a-z]*[\s:=]*\\?["']?(?:delete\b|\$)/gi;
  // la primera cola desde `colaDesde` empieza en `colaEn` (Infinity si no hay): vale para todo lugar entre los dos
  let colaDesde = Infinity;
  let colaEn = -1;
  for (let m = aparicion.exec(s); m; m = aparicion.exec(s)) {
    const e = m.index + m[0].length;
    let b = e;
    while (b < s.length && !finDeLinea(b)) b++;
    if (!(colaDesde <= e && e <= colaEn)) {
      cola.lastIndex = e;
      const c = cola.exec(s);
      colaDesde = e;
      colaEn = c ? c.index : Infinity;
    }
    if (colaEn <= b) return true;
    aparicion.lastIndex = b + 1;
  }
  const primeraY = (tramo, resto) => {
    const m = /Invoke-AzRestMethod\b/i.exec(tramo);
    return Boolean(m) && resto.test(tramo.slice(m.index + m[0].length));
  };
  return s.split(/[;|&]/).some((t) => primeraY(t, /\s@[A-Za-z_]/));
}
// `az` como palabra: sola, al final de una ruta (con barras de los dos lados) o pegada a una comilla o un paréntesis de un
// programa que la ejecuta (`system("az …`)
const esPalabraAz = (w) => /(?:^|[\\/:"'`({])az(?:\.cmd|\.exe)?$/i.test(w) || /az\.(?:cmd|exe)$/i.test(w);
/**
 * Una palabra sin las comillas, barras y paréntesis de sus bordes: lo mismo que `.replace(/^[\\"'`({$]+|[\\"'`)}]+$/g, '')`,
 * que probaba el final desde cada carácter de una tira larga y crecía con el cuadrado del largo. Sin bibliotecas: la usa
 * también el criterio de emergencia, que decide cuando faltan.
 */
function sinComillasDeLosBordes(palabra) {
  const izquierdo = '\\"\'`({$';
  const derecho = '\\"\'`)}';
  const s = String(palabra);
  let i = 0;
  while (i < s.length && izquierdo.includes(s[i])) i++;
  let j = s.length;
  while (j > i && derecho.includes(s[j - 1])) j--;
  return s.slice(i, j);
}

function nombraBorradoAzure(texto) {
  for (const tramo of String(texto || '').split(/[;|&\n\r]|\\[nr]/)) {
    if (REMOVE_AZ_RE.test(tramo) || invocaBorradoRest(tramo)) return true;
    const pal = tramo.split(/(?:\s|\\t)+/).map((x) => sinComillasDeLosBordes(x).toLowerCase()).filter(Boolean);
    for (let k = 0; k < pal.length; k++) {
      if (/(?:^|[\\/:"'`({])azd(?:\.exe)?$/.test(pal[k]) && pal[k + 1] === 'down') return true;
      if (!esPalabraAz(pal[k])) continue;
      const resto = pal.slice(k + 1);
      for (const g of ['group', 'lock', 'resource']) { const x = resto.indexOf(g); if (x >= 0 && resto.indexOf('delete', x + 1) > x) return true; }
      if (resto.includes('rest') && /(?:^|\s|\\t)(?:--m[a-z]*|-m)(?:\s|\\t|=)*[\\"'$]*delete(?![A-Za-z0-9_-])/i.test(tramo)) return true;
    }
  }
  return false;
}

// 🔴 Tope de tamaño ANTES de parsear. Un comando con decenas de miles de `<<` hacía que el parseo de
// heredocs tardara ~17 s (costo cuadrático): el reloj propio se consultaba DESPUÉS, el `timeout` del
// registro mataba el proceso primero, y un `timeout` vencido DEJA PASAR (pase adversarial 2026-09-15,
// reproducido con un comando de 275 KB que nombraba producción). Un comando real de más de 32 KB que
// no nombra bases pasa sin parsear; si nombra bases, se frena sin parsear.
// Lo que el shell expande esconde la clave del texto crudo: `Ser{ver,a}=<host>`, `Ser${X:-ver}=<host>` y
// `A=ver; … Ser$A=<host>` son `Server=<host>`, y `sql${NADA}cmd` es `sqlcmd`. Pasado el tope, un texto con llaves,
// una variable, una sustitución o un comodín (`{`, `$`, la comilla invertida, `*`, `?`, `[`; `sqlcm?` puede ser
// `sqlcmd`) también se frena sin parsear: sin expandir no se sabe qué arman (T-1057). Cuando el comando entero es un
// `cat` o un `tee` con un heredoc, su cuerpo no se mira para eso: es texto que se copia, y el shell no le abre llaves
// ni comodines (un JSON largo en `cat > f.json <<E` pasa). Sí se mira, con el resto, sin comillas ni barras y sin las
// variables vacías. En el corpus de comandos reales no hay ninguno de más de 32 KB.
const MAX_CMD = 32 * 1024;
const EXPANSION_QUE_ARMA = /[{$\x60*?[]/;   // \x60 es la comilla invertida
// las variables, sin recorrer de más: `[^{}$]*` se corta en la próxima `$`, así miles de `${` sin cerrar no crecen
// con el cuadrado del largo
const VARIABLE_SIMPLE = /\$\{[^{}$]*\}|\$(?:[A-Za-z_]\w*|\d+|[@*#?!-])/g;

/**
 * El texto sin el cuerpo de su heredoc, sólo en el caso seguro: el comando ENTERO es un `cat` o un `tee` con un heredoc
 * y, a lo sumo, palabras simples y la redirección a un archivo (`cat > f.json <<'E'`), su fin es una palabra simple
 * (o entera entre comillas), y la primera línea que lo dice es la última del comando. Ahí el cuerpo es texto que se
 * copia, no un comando: el shell no le abre llaves ni comodines. En cualquier otro caso (otro programa, un caño, un
 * `;`, `&`, `(`, una sustitución, algo después del fin) el texto vuelve entero: ante la duda, se mira. Lineal.
 */
const COPIA_CON_HEREDOC = /^[ \t]*(?:cat|tee)(?:[ \t]+(?:>>?[ \t]*)?[A-Za-z0-9_.\/=:@%+,-]+)*?[ \t]+<<(-?)[ \t]*(?:([A-Za-z0-9_.-]+)|'([A-Za-z0-9_.-]+)'|"([A-Za-z0-9_.-]+)")(?:[ \t]+(?:>>?[ \t]*)?[A-Za-z0-9_.\/=:@%+,-]+)*[ \t]*$/;
function sinCuerposDeHeredoc(texto) {
  const t = String(texto);
  const corte = t.indexOf('\n');
  if (corte < 0) return t;
  const m = COPIA_CON_HEREDOC.exec(t.slice(0, corte));
  if (!m) return t;
  const fin = m[2] || m[3] || m[4];
  const cuerpo = t.slice(corte + 1);
  // con el fin sin comillas el shell sí procesa el cuerpo: corre `$(…)` y la comilla invertida, y una barra al final
  // junta la línea con la siguiente (también antes de comparar el fin). Y `${…}` puede reevaluar texto (en zsh,
  // `${(e)X}` arma un `$(` que no está escrito), y `$[…]` es aritmética vieja, que evalúa el valor de una variable.
  // Ahí se saltea sólo si no hay nada de eso: un `$V` suelto, sí
  if (m[2] && /\$[({[]|\x60|\\\r?$/m.test(cuerpo)) return t;
  const lineas = cuerpo.split('\n');
  if (lineas.length > 1 && lineas[lineas.length - 1] === '') lineas.pop();
  const k = lineas.findIndex((l) => (m[1] ? l.replace(/^\t+/, '') : l) === fin);
  return k === lineas.length - 1 ? t.slice(0, corte) : t;
}

function emergencia(texto, e) {
  let dir = 'la carpeta del estado';
  try {
    const os = require('os'); const fs = require('fs'); const path = require('path');
    dir = (() => { try { const TH = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')); if (typeof TH.stateDir === 'function') return TH.stateDir(os.homedir()); } catch (_) { /* sin tycon-home.js: la casa propia si existe, si no la carpeta temporal */ } const propia = path.join(os.homedir(), '.tycon', 'state'); return fs.existsSync(propia) ? propia : path.join(os.tmpdir(), 'tycon-state'); })();   // la carpeta del estado la sabe tycon-home.js (story 8.23, tanda D: en /opt viaja su copia)
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'hook-errors.log'),
      `[${new Date().toISOString()}] prod-access-guard FALLÓ: ${(e && e.stack) || e}\n\n`, 'utf8');
  } catch { /* si ni eso se puede, queda el mensaje de abajo */ }
  // el criterio ancho (T-1071): una caída del juicio vigilado sale por acá, y lo que lo mandó a vigilar es la mención
  // se busca en el evento entero y en el comando ya decodificado: en el JSON un renglón cortado o una comilla van con
  // barras de más, y un nombre partido con ellos no se ve
  let protegido;
  let dicho = '';
  try { const ti = JSON.parse(texto).tool_input || {}; dicho = String(ti.command || ti.script || ''); } catch { /* ilegible: queda el texto crudo */ }
  try { protegido = mencionaProtegido(texto) || mencionaProtegido(dicho); } catch { protegido = CRUDO.test(String(texto || '')) || MENCION_PARCIAL.test(String(texto || '')) || nombraBorradoAzure(texto); }
  if (protegido) {
    process.stderr.write(mensaje('el freno de producción no pudo decidir (falla propia) y este comando nombra una base, un borrado en Azure o algo protegido.',
      [`El motivo quedó en hook-errors.log, en ${dir}.`,
       'Un freno que no pudo mirar NO deja pasar: «no sé» no es «no hay producción acá».',
       // escrito acá y no con una constante: este camino corre también si la falla llegó antes de que exista
       'Lo que el freno no juzgó no se corre por otro lado: no se lo pases a la persona para que lo corra en su terminal.']));
    // 🔴 Éste es el OTRO camino de bloqueo, y era el único que no dejaba línea: el freno frenó,
    //    y para la cuenta no existió. `reglaDelMotivo` ya tenía el código para nombrarlo
    //    (pase adversarial, 2026-09-16). `texto` es el comando crudo: de él sale la huella, nunca
    //    el texto — acá NO hay `ctx`, y usarlo tiraría un error que el try/catch se comería en
    //    silencio, que es exactamente el modo de falla que esta story persigue.
    recordDecision({ freno: 'prod-access-guard', regla: 'no-pude-mirar', veredicto: 'bloqueo', cmd: String(texto || '') });
    process.exit(2);
  }
  process.exit(0);
}

// ── la biblioteca de constancias, por su nombre de ahora o por el de antes ────────────────────────────────────────
// La biblioteca se llama `guard-record.js` desde el renombre a inglés (story 8.9, tanda C1). El freno la cargaba SÓLO
// por el nombre de antes, y eso anda donde ese nombre existe: en /opt/tycon (el instalador copia la biblioteca con
// los dos nombres) y en el repo del equipo (ahí es un reemplazo generado). La copia pública no lleva reemplazos: el
// freno frenaba y no dejaba constancia, y la falla caía en un `catch` vacío — para la cuenta ese freno no existía
// (story 8.7, T12 y T13 de guard-record.test.sh).
// Se busca primero el nombre de ahora y, si no carga, el de antes: anda en el repo del equipo (los dos), en la copia
// pública (sólo el de ahora) y en un /opt/tycon de una instalación vieja (sólo el de antes, o los dos).
// 🔴 Que no cargue NINGUNA de las dos no cambia la decisión —frenar no depende de la constancia— pero no queda
// callado: va a hook-errors.log, que es lo que el aviso de arranque cuenta. Una sola vez por proceso.
// Los dos `require` van con la ruta literal a propósito: el control de que todo lo que el freno carga se copie a /opt
// los lee del texto (T25 de legacy-names.test.js).
let guardRecordLib;                       // undefined = todavía no se buscó · null = no se pudo cargar ninguna
function loadGuardRecord() {
  if (guardRecordLib !== undefined) return guardRecordLib;
  const failures = [];
  try { guardRecordLib = require('../lib/guard-record.js'); return guardRecordLib; } catch (e) {
    failures.push(`guard-record.js: ${(e && (e.code || e.message)) || e}`);
  }
  try { guardRecordLib = require('../lib/constancia-freno.js'); return guardRecordLib; } catch (e) {
    failures.push(`el nombre de antes: ${(e && (e.code || e.message)) || e}`);
  }
  guardRecordLib = null;
  try {
    const os = require('os'); const fs = require('fs'); const path = require('path');
    const dir = (() => { try { const TH = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')); if (typeof TH.stateDir === 'function') return TH.stateDir(os.homedir()); } catch (_) { /* sin tycon-home.js: la casa propia si existe, si no la carpeta temporal */ } const propia = path.join(os.homedir(), '.tycon', 'state'); return fs.existsSync(propia) ? propia : path.join(os.tmpdir(), 'tycon-state'); })();   // la carpeta del estado la sabe tycon-home.js (story 8.23, tanda D: en /opt viaja su copia)
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'hook-errors.log'),
      `[${new Date().toISOString()}] prod-access-guard no pudo cargar la biblioteca de constancias (${failures.join(' · ')}): `
      + 'la decisión se tomó igual, pero no quedó anotada en frenos.jsonl. Reinstalá el freno o actualizá el arnés.\n\n', 'utf8');
  } catch { /* si ni eso se puede escribir, la decisión del freno sigue siendo la misma */ }
  return null;
}
// La línea canónica que lee la cuenta del tablero (story 2.6). Nunca rompe ni cambia la decisión de quien la llama.
function recordDecision(entry) {
  if (SEGUNDA_LECTURA && entry && entry.veredicto !== 'bloqueo') return;
  const lib = loadGuardRecord();
  if (!lib) return;
  try { lib.anotar(entry); } catch { /* ayuda, no evidencia */ }
}

function mensaje(motivo, detalle = []) {
  return [
    '🛑 FRENO DE PRODUCCIÓN — es a propósito, no es un error de configuración y no se rodea.',
    '',
    `Motivo: ${motivo}`,
    ...(detalle.length ? [''].concat(detalle.map((d) => `   ${d}`)) : []),
    '',
    ...CAMINO_DE_LA_PUERTA,
    '',
    '   Cómo seguir: pasá la sentencia por la puerta (la forma de arriba) y la persona la aprueba en el cuadro.',
    '',
  ].join('\n');
}

// Lo que dice todo mensaje que frena algo de producción: la puerta consulta Y cambia (con el cuadro), el firewall se
// abre por la puerta, y el camino de emergencia está escrito. Sin esto, un incidente con producción caída se demoró:
// el asistente vio sólo «select …», no encontró cómo abrir el firewall y mandó a la persona al portal.
const CAMINO_DE_LA_PUERTA = [
  '   Para consultar O CAMBIAR una base de producción hay UNA sola forma, y cada sentencia abre un cuadro de aprobación:',
  "     /opt/tycon/bin/tycon-prod-sql <host> '<sentencia>' [--max-rows N]   (un select, o un cambio como alter database …)",
  '   Si la conexión la rechaza el firewall (40615, «is not allowed to access the server»), se abre por la puerta y la',
  '   persona lo aprueba con su click en la sesión; la regla se cierra sola cuando termina la sesión que la pidió, o a',
  '   las 8 h: /opt/tycon/bin/tycon-prod-sql --open-firewall <host>',
  '   Un cambio de administración de Azure (alertas, tamaño o plan) va por la puerta, con el mismo cuadro:',
  '     /opt/tycon/bin/tycon-prod-sql --azure <el comando de az, sin «az»>   (las lecturas, list y show, sin cuadro)',
  '   Todas las formas, sin tocar producción: /opt/tycon/bin/tycon-prod-sql --help',
  '   Producción caída: guides/production-with-permission.md § «Emergencia: producción caída» (firewall, diagnóstico, cambio).',
];

// El mensaje de un borrado en Azure: la puerta no borra nada, así que no se la nombra ni se sugiere un rodeo.
function mensajeSinPuerta(motivo, detalle = []) {
  return [
    '🛑 FRENO DE PRODUCCIÓN — es a propósito, no es un error de configuración y no se rodea.',
    '',
    `Motivo: ${motivo}`,
    ...(detalle.length ? [''].concat(detalle.map((d) => `   ${d}`)) : []),
    '',
    '   Cómo seguir: esto lo hace la persona, no el agente; contale qué querías hacer y por qué.',
    '',
  ].join('\n');
}

function reglaDelMotivo(motivo) {
  const m = String(motivo || '');
  // story 8.14, AC 14: un nombre que el freno no sabe leer dentro del alcance protegido NO es una falla del freno —
  // tiene su propia regla, y por eso va antes que «no pude mirar» (el motivo cita la palabra del comando)
  if (/^ese comando escribe en una carpeta protegida con un nombre que el freno no sabe leer como el shell/.test(m)) return 'nombre-indecidible';
  if (/no pude|no encontr|sin tiempo|no parece/i.test(m)) return 'no-pude-mirar';
  if (/no est. declarado/i.test(m)) return 'host-no-declarado';
  if (/can.nica|secuestr/i.test(m)) return 'puerta-no-canonica';
  return 'produccion';
}

// `reglaFija`: la regla la dice quien frena cuando el motivo CITA texto del comando (una palabra, un servicio, un host sin
// resolver). Leerla del motivo con `reglaDelMotivo` clasificaba como «no pude mirar» —y mandaba a hook-errors.log como falla
// del freno— una escritura legítima cuyo comando decía «no pude abrir» (pase adversarial de la 8.14 A, #41).
function frenar(motivo, detalle, ctx, reglaFija, { sinPuerta = false } = {}) {
  const regla = reglaFija || reglaDelMotivo(motivo);
  try { registrar(ctx, { bloqueo: true, motivo }); } catch { /* el registro es ayuda, no evidencia */ }
  // la línea canónica que lee la cuenta del tablero (story 2.6): sin host, sin sentencia
  // `causa`: el motivo de un bloqueo de `produccion`, que frena por causas distintas (lista de guard-record.js)
  recordDecision({ freno: 'prod-access-guard', regla, veredicto: 'bloqueo', cmd: ctx && ctx.cmd, motivo: (ctx && ctx.causa) || undefined });
  // lo que se frena por NO PODER MIRAR (snapshot, índice, reloj) va también a hook-errors.log, que es lo
  // que el aviso de arranque cuenta — si no, esas fallas no las veía nadie (revisores)
  if (regla === 'no-pude-mirar' && /no pude|no pudo|no encontré|sin tiempo|no parece/.test(motivo)) {
    try {
      const os = require('os'); const fs = require('fs'); const path = require('path');
      const dir = (() => { try { const TH = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')); if (typeof TH.stateDir === 'function') return TH.stateDir(os.homedir()); } catch (_) { /* sin tycon-home.js: la casa propia si existe, si no la carpeta temporal */ } const propia = path.join(os.homedir(), '.tycon', 'state'); return fs.existsSync(propia) ? propia : path.join(os.tmpdir(), 'tycon-state'); })();   // la carpeta del estado la sabe tycon-home.js (story 8.23, tanda D: en /opt viaja su copia)
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'hook-errors.log'), `[${new Date().toISOString()}] prod-access-guard NO PUDO MIRAR (frenó): ${motivo}\n\n`, 'utf8');
    } catch { /* noop */ }
  }
  process.stderr.write(sinPuerta ? mensajeSinPuerta(motivo, detalle) : mensaje(motivo, detalle));
  process.exit(2);
}

function registrar(ctx, extra) {
  if (SEGUNDA_LECTURA && !(extra && extra.bloqueo)) return;
  const os = require('os'); const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
  const dir = (() => { try { const TH = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')); if (typeof TH.stateDir === 'function') return TH.stateDir(os.homedir()); } catch (_) { /* sin tycon-home.js: la casa propia si existe, si no la carpeta temporal */ } const propia = path.join(os.homedir(), '.tycon', 'state'); return fs.existsSync(propia) ? propia : path.join(os.tmpdir(), 'tycon-state'); })();   // la carpeta del estado la sabe tycon-home.js (story 8.23, tanda D: en /opt viaja su copia)
  fs.mkdirSync(dir, { recursive: true });
  const linea = {
    ts: new Date().toISOString(),
    host: (ctx && ctx.host) || null,
    proyecto: (ctx && ctx.repos && ctx.repos[0]) || null,
    // la SENTENCIA no se anota nunca (AC 23): sólo su huella, para poder correlacionar
    sha256: ctx && ctx.cmd ? crypto.createHash('sha256').update(ctx.cmd).digest('hex') : null,
    ...extra,
  };
  fs.appendFileSync(path.join(dir, 'production.log'), JSON.stringify(linea) + '\n', 'utf8');
}

// ── la puerta ─────────────────────────────────────────────────────────────────────────────────
// Programas que sólo LEEN o MENCIONAN: para quien mantiene el arnés, mirar o documentar la puerta es
// rutina, y frenarlo con «se invocó de una forma que no es la canónica» es un mensaje falso además
// de molesto — así muere un control (pase adversarial 2026-09-15, H4).
// 🔴 `git` entró el 2026-09-15, el día de la instalación y en vivo: un
// `git log -- scripts/produccion/tycon-prod-sql` —leer la historia del propio archivo— se frenaba como
// si fuera una invocación no canónica, y le pasa igual con `show`, `diff`, `blame` y `add`. Un freno que
// muerde en comandos de todos los días se apaga en una semana. Ninguno de estos programas EJECUTA lo
// que recibe como ruta, a diferencia de `bash -c`, `eval` o `xargs`, que siguen frenados.
// Fuera de la lista, porque corren un programa: `awk` (`system()`), `sed` (el comando `e`) y `open`. Los de la lista
// que lo corren con una opción la tienen en `OPCIONES_QUE_EJECUTAN`, y `git` en `gitQueLee`.
const LECTORES_DE_TEXTO = new Set(['which', 'type', 'whence', 'man', 'echo', 'printf', 'cat', 'bat', 'less', 'more', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'wc', 'stat', 'ls', 'file', 'diff', 'shasum', 'md5', 'code', 'git', 'cp', 'mv', 'chmod', 'chown', 'basename', 'dirname', 'realpath', 'readlink', 'find', 'sort', 'uniq']);
// Las opciones con que un lector corre otro programa. Las largas de `sort` y `ag` se aceptan abreviadas (`--comp`,
// `--pag`), así que se compara el principio.
const OPCIONES_QUE_EJECUTAN = {
  find: /^-(exec|execdir|ok|okdir)$/,
  rg: /^--(pre|hostname-bin)(=|$)/,
  ag: /^--pag/,
  sort: /^--co/,
  man: /^-[A-Za-z]*[PH]|^--(pag|htm)/,
  bat: /^--pager(=|$)/,
  less: /^\+|^-k|^--les/,
  more: /^\+|^-k|^--les/,
  // code: cualquier opción salvo las de abrir un archivo (Electron y la línea de órdenes de VS Code tienen varias que
  // corren un programa o instalan algo)
  code: /^-(?!(r|g|n|w|d|a)$|-(reuse-window|new-window|wait|goto|diff|add)$)/,
};
Object.setPrototypeOf(OPCIONES_QUE_EJECUTAN, null);
// Los subcomandos de git que leen o registran: el resto (`difftool`, `bisect`, `rebase`, `submodule`, un alias…) puede
// correr un programa.
const GIT_QUE_LEE = new Set(['log', 'show', 'diff', 'blame', 'annotate', 'status', 'add', 'rm', 'mv', 'restore', 'ls-files',
  'ls-tree', 'grep', 'cat-file', 'rev-parse', 'rev-list', 'shortlog', 'whatchanged', 'diff-tree', 'diff-index', 'commit',
  'checkout', 'switch', 'stash', 'branch', 'cherry-pick', 'reset', 'tag', 'describe', 'reflog', 'merge-base', 'show-branch',
  'push', 'fetch', 'pull', 'merge', 'worktree', 'clean', 'remote', 'config']);
// Las claves de `git -c` que no corren nada: colores y formato de la salida
const GIT_C_QUE_LEE = /^(color\.[\w.-]+|core\.quotepath|diff\.renames|log\.date|log\.decorate|grep\.linenumber)=/i;
// Las variables que pueden ir delante de un lector: idioma, zona, terminal y colores, y un pager que es `cat`, `less`
// o `more` sin nada más. Cualquier otra (`GIT_PAGER=<programa>`, `LESSOPEN=…`, `PATH=…`) puede cambiar lo que corre.
const VARIABLE_QUE_LEE = /^(TZ|LANG|LANGUAGE|LC_\w+|TERM|COLUMNS|LINES|NO_COLOR|CLICOLOR|CLICOLOR_FORCE|FORCE_COLOR)=|^(PAGER|GIT_PAGER|MANPAGER|BAT_PAGER)=["']?(cat|less|more)["']?$/;

/** `git …` lee sin correr otro programa: `-c` sólo de formato, ni `--config-env` ni `--exec-path`, un subcomando que lee, y `grep` sin `-O`. */
function gitQueLee(t) {
  for (let i = 1; i < t.length; i++) {
    const a = desescapar(t[i]);
    if (a === '-c') { if (!GIT_C_QUE_LEE.test(desescapar(t[i + 1] || ''))) return false; i++; continue; }
    if (/^(-c|--config-env|--exec-path|--upload-pack|--receive-pack)/.test(a)) return false;
    if (['-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--attr-source'].includes(a)) { i++; continue; }
    if (a.startsWith('-')) continue;
    if (!GIT_QUE_LEE.has(a)) return false;
    const resto = t.slice(i + 1).map(desescapar);
    // `--open-files-in-pager` se acepta abreviado (`--open`, `--op`); `--o` solo es ambiguo con `--or`
    if (a === 'grep') return !resto.some((x) => /^-[A-Za-z]*O|^--op/.test(x));
    // el programa del otro lado (`--upload-pack`, `--receive-pack`, `--exec`), también abreviado
    if (['push', 'fetch', 'pull'].includes(a)) return !resto.some((x) => /^--(upl|rec|e)/.test(x));
    // un remoto `ext::<programa>` corre ese programa
    if (a === 'remote') return !resto.some((x) => x.includes('::'));
    // `git config` sólo para leer: escribir un alias `!…` deja algo que corre después
    if (a === 'config') return resto.some((x) => /^(--get|--get-all|--get-regexp|--list|-l)$/.test(x));
    return true;
  }
  return true;
}

/**
 * ¿El programa de `t` es un lector, y así como está escrito no corre otro programa? `prefijo` es lo que va delante del
 * programa (variables, `sudo`, `env`…): una variable ahí que no sea de `VARIABLE_QUE_LEE` cambia lo que corre.
 */
function lectorQueNoEjecuta(t, prefijo) {
  const prog = basename(t[0]);
  if (!LECTORES_DE_TEXTO.has(prog)) return false;
  const variables = prefijo.match(/(?:^|\s)[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)/g) || [];
  if (variables.some((v) => !VARIABLE_QUE_LEE.test(v.trim()))) return false;
  if (prog === 'git') return gitQueLee(t);
  const op = OPCIONES_QUE_EJECUTAN[prog];
  return !op || !t.slice(1).some((x) => op.test(desescapar(x)));
}
// Lo que puede recibir por un tubo lo que escribe otro sin correrlo: los lectores (con sus opciones) y unos pocos que
// sólo cortan o dan formato. Cualquier otro (un shell, un intérprete, `xargs`, `awk`, `sed`, `env sh`…) puede correrlo.
const RECIBEN_SIN_CORRER = new Set(['cut', 'tr', 'column', 'nl', 'fold', 'paste', 'jq', 'pbcopy', 'tee']);
// Los lectores que NO ejecutan lo que reciben, con ninguna opción: son los únicos que dejan pasar un `for` que nombra la
// puerta (ver «la puerta, sólo en su forma canónica»). Quedan afuera los que pueden correr un programa (`find -exec`,
// `git`, `less`, `rg --pre`, `sort --compress-program`) y los que escriben en un argumento (`uniq A B`, `file -C`).
const LEEN_SIN_EJECUTAR = new Set(['echo', 'printf', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'wc', 'stat', 'ls',
  'diff', 'shasum', 'md5', 'basename', 'dirname', 'realpath', 'readlink', 'cut', 'tr', 'which', 'type']);
const PUERTA = '/opt/tycon/bin/tycon-prod-sql';
const NOMBRE_PUERTA = 'tycon-prod-sql';
// El camino corto del arnés recibe la lista de archivos que va a tocar, y esa lista puede nombrar el archivo de la
// puerta: es un dato, no una llamada. Vale sólo así, entero: `node <el marker.js del arnés instalado> adhoc set …` como
// el único comando de la línea (otro de antes, como un `export`, cambiaría lo que corre node), el programa escrito tal
// cual, nada delante (ni variables, ni `env`, ni `sudo`), ninguna opción de node, el marker.js de la carpeta que el
// arnés resuelve en esta máquina (no otro con el mismo nombre), sin un heredoc, y fuera de las comillas simples sólo
// palabras literales: ni `$`, ni comillas dobles, ni escapes, ni comodines o paréntesis (en zsh un comodín con
// calificador corre código).
const HARNESS_MARKER = ['skills', 'tycon-pipeline', 'scripts', 'marker.js'];
const LITERAL_OUTSIDE_QUOTES = /^[\w./:@+, -]*$/;
function outsideSingleQuotes(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "'") { out += s[i]; continue; }
    const j = s.indexOf("'", i + 1);
    if (j < 0) return null;
    out += ' ';
    i = j;
  }
  return out;
}
function isHarnessLaneList(todo, texto, crudos, t) {
  if (String(texto).includes('__HEREDOC__') || crudos.length !== t.length) return false;
  if (String(todo).trim() !== String(texto).trim()) return false;
  const bare = outsideSingleQuotes(String(texto).trim());
  if (bare === null || !LITERAL_OUTSIDE_QUOTES.test(bare)) return false;
  if (t.length < 4 || desescapar(t[0]) !== 'node' || t[2] !== 'adhoc' || t[3] !== 'set') return false;
  const fs = require('fs'); const path = require('path');
  const given = t[1];
  if (!path.isAbsolute(given)) return false;
  let harness = null;
  try { harness = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).harnessDir(process.env.HOME || require('os').homedir()); } catch (_) { return false; }
  if (!harness) return false;
  try { return fs.realpathSync(given) === fs.realpathSync(path.join(harness, ...HARNESS_MARKER)); } catch (_) { return false; }
}
// Lista BLANCA: ruta absoluta, nada antes ni después, la sentencia en UN argumento entre comillas
// simples (o dobles sin $, ` ni \). Una lista negra de envoltorios no se puede completar: la Task 0
// encontró cinco que esquivan la regla de preguntar (bash -c, sh -c, eval, ruta relativa, alias).
// El host: charset estricto de nombre de host (con puerto/instancia del cliente). NUNCA `\S+` —
// ahí entraban `;`, `&&`, `|`, `$( )` y `` ` ``, y el shell parte el comando después de que el freno
// ya dijo que sí (pase adversarial 2026-09-15).
const HOST_CANONICO = '[A-Za-z0-9][A-Za-z0-9._:,\\-]*';
// La sentencia: entre comillas simples (con la forma `'\''` del shell para una comilla adentro), o
// entre dobles sin `$`, `` ` `` ni `\`. Sin la primera, una consulta con apóstrofo Y `$` no se podía
// expresar por ninguna vía, y una puerta que no sirve para el trabajo real es una puerta que se rodea.
const SENTENCIA = `(?:'(?:[^']|'\\\\'')*'|"[^"$\`\\\\]*")`;
const RUTA_PUERTA = PUERTA.replace(/\//g, '\\/');
const CANONICA = new RegExp(`^${RUTA_PUERTA} (${HOST_CANONICO}) ${SENTENCIA}(?: --max-rows \\d+)?$`);
const CANONICA_RECLAS = new RegExp(`^${RUTA_PUERTA} --reclassify (${HOST_CANONICO})$`);
const CANONICA_VERIF = new RegExp(`^${RUTA_PUERTA} --verify$`);
// `--load-key <host>`: deja en el Escritorio el archivo con el que la PERSONA carga usuario y
// contraseña. No lee nada del Llavero ni consulta ninguna base; el disparador antes era «corré una
// consulta que falle», que es un rodeo (2026-09-15).
const CANONICA_CARGA = new RegExp(`^${RUTA_PUERTA} --load-key (${HOST_CANONICO})$`);
// `--open-firewall <host>` y `--close-firewall <host>`: la regla de firewall de ESTA máquina, con el mismo cuadro. Sólo
// el host: `--session <id>` lo pasa el hook de fin de sesión, que no pasa por acá, y cualquier otro argumento (un
// rango, una IP, un nombre de regla) no es canónico.
const CANONICA_FIREWALL = new RegExp(`^${RUTA_PUERTA} --(?:open|close)-firewall (${HOST_CANONICO})$`);
// `--locks`, sola: dice qué servidores de producción tienen el candado de Azure (sólo lee)
const CANONICA_CANDADOS = new RegExp(`^${RUTA_PUERTA} --locks$`);
// `--azure <az sin «az»>`: un cambio de administración de un recurso de producción en Azure (alertas, tamaño o plan), con
// el cuadro; las lecturas, sin cuadro. Cada argumento, una palabra sin nada que el shell expanda o un texto entre
// comillas simples (sin una comilla adentro). La lista de lo que tiene camino es la misma que aplica la puerta, que es la
// que manda: el freno la repite para que el mensaje diga qué hacer con lo que no lo tiene.
const PALABRA_AZ = "(?:[A-Za-z0-9._:/=,+%-]+|'[^']*')";
const CANONICA_AZURE = new RegExp(`^${RUTA_PUERTA} --azure((?: ${PALABRA_AZ})+)$`);
const AZURE_CAMBIOS = new Set(['monitor metrics alert create', 'monitor metrics alert update', 'monitor metrics alert delete',
  'sql db update', 'sql elastic-pool update']);
const AZURE_LECTURAS = new Set(['monitor metrics alert show', 'monitor metrics alert list', 'monitor metrics list',
  'monitor metrics list-definitions', 'sql db show', 'sql db list', 'sql db list-usages', 'sql db list-editions',
  'sql server show', 'sql server list', 'sql elastic-pool show', 'sql elastic-pool list']);
/** La operación de `az` (las palabras antes de la primera opción), o null si no se puede leer. */
function operacionAz(palabras) {
  const op = [];
  for (const w of palabras) { if (w.startsWith('-') || w.startsWith("'")) break; op.push(w.toLowerCase()); }
  return op.length ? op.join(' ') : null;
}
/**
 * Por qué `--azure` no acepta estas palabras, o null: `{ motivo, detalle }`. Lo usan el corte (paso 3) y el mensaje que
 * arma el comando por la puerta (paso 4), para que el freno nunca sugiera algo que después frena.
 * 🔴 `az` lee un archivo cuando un argumento empieza con «@» Y cuando lo que sigue a su primer «=» empieza con «@»
 * (`--name=@ruta`, `--set clave=@ruta`; con «@-», la entrada estándar). Mirar sólo el principio dejaba que una lectura
 * sin cuadro trajera a la conversación cualquier archivo, también la credencial de Azure (pase adversarial del pedido).
 */
function rechazoAzure(palabras, op) {
  const crudas = palabras.map((w) => w.replace(/^'|'$/g, ''));
  if (crudas.some((w) => /(?:^|=)@/.test(w))) {
    return { motivo: 'un argumento de --azure trae «@» al principio o después de un «=»: az leería el contenido de un archivo, y ni el cuadro ni la persona lo ven.',
      detalle: ['Escribí el valor en línea, entre comillas simples.'] };
  }
  if (crudas.some((w) => w === '--debug' || w === '--verbose')) {
    return { motivo: '--debug y --verbose no pasan por --azure: az imprimiría los pedidos con sus encabezados, y la credencial de Azure llegaría a la conversación.',
      detalle: ['Corré el mismo comando sin esa opción.'] };
  }
  if (op && /^sql server firewall-rule\b/.test(op)) {
    return { motivo: 'la regla de firewall no va por --azure.', detalle: [
      'La IP de esta máquina la habilita la puerta: la corrés vos y el dueño la aprueba con su click en esta sesión; la regla',
      'se cierra sola cuando termina la sesión que la pidió, o a las 8 h: /opt/tycon/bin/tycon-prod-sql --open-firewall <host>',
      'Otra regla (otra IP, un rango) no tiene camino aprobado: dejale el comando a la persona para que lo corra en su terminal.',
    ] };
  }
  if (!op || (!AZURE_CAMBIOS.has(op) && !AZURE_LECTURAS.has(op))) {
    return { motivo: `«${op || 'esa operación'}» no tiene camino aprobado por la puerta.`, detalle: [
      'Por --azure pasan los cambios de alertas (monitor metrics alert create|update|delete) y de tamaño o plan',
      '(sql db update, sql elastic-pool update), y sus lecturas (list y show).',
      'Para esta operación, dejale el comando a la persona para que lo corra en su terminal, y decile qué hace.',
    ] };
  }
  return null;
}
// `--help` (o `-h`), sola: imprime las formas y el camino de emergencia; no lee la clave, no consulta y no llama a `az`
const CANONICA_AYUDA = new RegExp(`^${RUTA_PUERTA} (?:--help|-h)$`);
// `--delete-group <grupo>`, sólo el nombre: la puerta comprueba que el grupo no es de producción antes de pedir el borrado.
// El corte de `az group delete` directo (paso 3b) no cambia.
// Un nombre con paréntesis (Azure los permite) va entre comillas simples: sin ellas el shell los lee como sintaxis.
const CANONICA_BORRAR_GRUPO = new RegExp(`^${RUTA_PUERTA} --delete-group (?:[A-Za-z0-9._][A-Za-z0-9._-]{0,89}|'[A-Za-z0-9._()][A-Za-z0-9._()-]{0,89}')$`);
// `<host> --file <ruta>`: la consulta desde un archivo no pasa, porque el cuadro de aprobación muestra el comando y no el
// contenido del archivo. Cuando el archivo se puede pasar a una consulta en línea, el freno da ese comando listo. La ruta
// sin comillas, espacios ni nada que el shell expanda, y sin «-» al principio.
const RUTA_ARCHIVO = '[A-Za-z0-9._/~@+][A-Za-z0-9._/~@+-]*';
const FORMA_ARCHIVO = new RegExp(`^${RUTA_PUERTA} (${HOST_CANONICO}) --file (${RUTA_ARCHIVO})(?: --sha256 (\\S*))?(?: --max-rows (\\d+))?$`);
const TOPE_ARCHIVO = 64 * 1024;

// lo que haría ver en el cuadro otra cosa que los bytes que corren: controles C0 (salvo salto de línea y tabulador), DEL
// y C1; invisibles, rellenos y marcas de dirección; selectores de variación y caracteres de etiqueta. La lista es cerrada
// a propósito: lo que no está pasa, y lo cuenta el tope de renglones. La misma lista en la puerta.
const CONTROL_QUE_ENGANA = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/u;
const INVISIBLE_QUE_ENGANA = /[\u{ad}\u{34f}\u{61c}\u{115f}\u{1160}\u{17b4}\u{17b5}\u{180b}-\u{180e}\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2028}\u{2029}\u{2060}-\u{206f}\u{2800}\u{3164}\u{fe00}-\u{fe0f}\u{feff}\u{ffa0}\u{fff9}-\u{fffc}\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/u;
/** El motivo por el que el texto engañaría en el cuadro, o null. Un carácter de reemplazo es lo que llega de bytes que
 * no son UTF-8: la entrada del freno ya viene decodificada. */
function caracterQueEngana(texto) {
  if (!texto.isWellFormed() || texto.includes('\u{fffd}')) return 'no es texto UTF-8 válido';
  if (CONTROL_QUE_ENGANA.test(texto)) return 'tiene caracteres de control (como un retorno de carro o una secuencia de la terminal): en el cuadro se vería otra cosa que lo que corre';
  if (INVISIBLE_QUE_ENGANA.test(texto)) return 'tiene caracteres invisibles o de dirección: en el cuadro se leería otra cosa que lo que corre';
  return null;
}

// el cuadro corta el principio sin aviso: el tope es el de la puerta (tycon-prod-sql), 20 renglones de 60 columnas y
// hasta 1200 caracteres
const TOPE_RENGLONES = 20;
const COLUMNAS_CUADRO = 60;
const TOPE_CARACTERES = 1200;
// el tope de la consola que pide la puerta en primer plano, en ms: su turno espera hasta 90 s y el cuadro hasta 120 s,
// así que 5 minutos los cubren con margen
const TOPE_PUERTA_MS = 300000;
// Todo lo que está desde U+1100 (donde empiezan los anchos) cuenta 2, y un emoji también: así no hace falta la tabla
// entera de anchos de Unicode, y lo que en verdad es angosto se cuenta de más, nunca de menos.
const ANCHO_DOBLE = /[\u{1100}-\u{10ffff}]|\p{Extended_Pictographic}/u;
/** Cuántos renglones de pantalla ocupa el texto: un tabulador avanza a la siguiente columna múltiplo de 8, un carácter
 * ancho o un emoji cuenta 2 y todo lo demás 1 (un combinante también: el conteo nunca queda por debajo de lo que se ve).
 * Lo que no entra en lo que queda del renglón baja entero al siguiente, como lo corta la pantalla. */
function renglonesDePantalla(texto) {
  let total = 0;
  for (const renglon of texto.split('\n')) {
    let filas = 1; let col = 0;
    for (const c of renglon) {
      const ancho = c === '\t' ? 8 - (col % 8) : ANCHO_DOBLE.test(c) ? 2 : 1;
      if (col + ancho > COLUMNAS_CUADRO) { filas++; col = 0; }
      col += c === '\t' ? 8 - (col % 8) : ancho;
    }
    total += filas;
  }
  return total;
}

/** Las reglas de la sentencia de la puerta (`validar_sentencia`), renglón por renglón como su grep: el motivo por el que
 * la rechazaría, o null. */
function sentenciaQueLaPuertaRechaza(texto) {
  const renglones = texto.split('\n');
  if (!texto.trim()) return 'la consulta está vacía';
  if (texto.startsWith('-')) return 'la consulta empieza con «-»: la puerta la tomaría como una opción';
  if (renglones.some((r) => /(?:^|\s)go(?:\s*$|\s*;)/i.test(r))) return 'la consulta tiene un separador de lote (GO)';
  if (renglones.some((r) => /^\s*(?::|!!)/.test(r))) return 'la consulta tiene un renglón que el cliente toma como un comando del cliente («:» o «!!»)';
  return null;
}

/**
 * El archivo de una consulta: común (no un enlace, una carpeta ni un dispositivo), de 64 KB o menos, texto UTF-8, no
 * protegido por el freno, terminado en `.sql` y fuera de una carpeta oculta. Lo que el freno lee le llega al asistente en
 * el mensaje, así que no lee otra cosa que una consulta: una credencial o un `.env` no se vuelven texto de la
 * conversación. Devuelve `{ texto }` o `{ error }`.
 */
function leerArchivoDeConsulta(ruta) {
  const fs = require('fs'); const path = require('path');
  const casa = process.env.HOME || require('os').homedir();
  const abs = ruta.startsWith('~/') ? path.join(casa, ruta.slice(2)) : path.resolve(carpetaDelComando || process.cwd(), ruta);
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { return { error: `no encuentro el archivo ${ruta} (${e.code || e.message})` }; }
  if (st.isSymbolicLink()) return { error: `${ruta} es un enlace: puede apuntar a otra cosa entre el cuadro y la puerta` };
  if (!st.isFile()) return { error: `${ruta} no es un archivo común` };
  if (st.size > TOPE_ARCHIVO) return { error: `${ruta} mide ${st.size} bytes: el tope es ${TOPE_ARCHIVO} (más que eso no se lee entero en pantalla)` };
  const base = path.basename(abs);
  if (NOMBRES_PROTEGIDOS.includes(base) || base === 'production.log') {
    return { error: `${ruta} es un archivo protegido por el freno, no una consulta` };
  }
  if (!/\.sql$/i.test(base)) return { error: `${ruta} no termina en .sql: el freno sólo lee consultas` };
  if (abs.split(path.sep).some((p) => p.startsWith('.') && p !== '.' && p !== '..')) {
    return { error: `${ruta} está dentro de una carpeta oculta: el freno sólo lee consultas, no lo que vive ahí` };
  }
  let buf;
  try { buf = fs.readFileSync(abs); } catch (e) { return { error: `no pude leer ${ruta} (${e.code || e.message})` }; }
  let texto;
  try { texto = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) { return { error: `${ruta} no es texto UTF-8` }; }
  // el salto de línea del final del archivo (también el de Windows) dejaría un renglón vacío en el cuadro; los de adentro
  // quedan, y un retorno de carro adentro sigue frenando
  texto = texto.replace(/(?:\r?\n)+$/, '');
  const engano = caracterQueEngana(texto);
  if (engano) return { error: `${ruta} ${engano}` };
  return { texto };
}

// El tope de horas de una regla de firewall de producción (prod-firewall-close.js, TOPE_HORAS) se aplica en el barrido,
// que corre al arrancar o terminar una sesión: una sola sesión larga no lo dispara. Este freno corre antes de cada
// comando: si el estado muestra una regla pasada del tope (o sin fecha que se pueda leer), lanza el barrido aparte, sin
// esperarlo, a lo sumo una vez cada 10 minutos. No decide nada del comando y nunca frena por esto.
const TOPE_FIREWALL_MS = 8 * 3600 * 1000;
function barrerFirewallVencido() {
  try {
    const os = require('os'); const fs = require('fs'); const path = require('path');
    // la carpeta del estado la sabe tycon-home.js (en /opt viaja su copia al lado); sin ella no se barre acá
    const dir = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(os.homedir());
    const estado = path.join(dir, 'production-firewall.json');
    if (!fs.existsSync(estado)) return;
    const reglas = (JSON.parse(fs.readFileSync(estado, 'utf8')).reglas) || [];
    const vencida = reglas.some((r) => { const t = Date.parse((r && r.abierta) || ''); return !Number.isFinite(t) || Date.now() - t > TOPE_FIREWALL_MS; });
    if (!vencida) return;
    const marca = `${estado}.barrido-por-tope`;
    // la hora del último barrido va escrita adentro, no en la fecha del archivo: tocarlo (`touch`) no lo saltea (T-1039)
    try {
      // un archivo común: una tubería o un enlace en su lugar no se leen (colgarían el freno), y el barrido va
      const ultimo = fs.lstatSync(marca).isFile() ? Date.parse(fs.readFileSync(marca, 'utf8').trim()) : NaN;
      if (Number.isFinite(ultimo) && ultimo <= Date.now() && Date.now() - ultimo < 10 * 60 * 1000) return;
    } catch (_) { /* sin marca: va */ }
    // lo que no es un archivo común se saca antes: escribir en una tubería se queda esperando
    try { if (!fs.lstatSync(marca).isFile()) fs.unlinkSync(marca); } catch (_) { /* no está: se crea */ }
    fs.writeFileSync(marca, new Date().toISOString());
    const cierre = path.join(__dirname, 'prod-firewall-close.js');
    if (!fs.existsSync(cierre)) return;
    const { spawn } = require('child_process');
    const hijo = spawn(process.execPath, [cierre], { detached: true, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    hijo.stdin.end(JSON.stringify({ hook_event_name: 'SessionStart', source: 'tope-del-firewall' }));
    hijo.unref();
  } catch (_) { /* el tope se vuelve a mirar en el próximo arranque o fin de sesión */ }
}

/**
 * Juzga el comando con la otra lectura de los heredocs (`heredocsLeidos`), en un proceso aparte. Si frena, este freno
 * frena con su motivo. Si no terminó, o se cayó, es «no pude mirar»: frena si el comando nombra bases o un borrado en
 * Azure, y si no sigue con la primera lectura.
 */
function segundaLectura(entrada, cmd, nombraBases) {
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [__filename, '--quote-reading'], { input: entrada, encoding: 'utf8', timeout: TOPE_SEGUNDA_MS, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 1 << 20 });
  if (r.status === 2) {
    process.stderr.write(r.stderr || mensaje('la otra lectura de los heredocs de este comando frena.'));
    process.exit(2);
  }
  if (r.status !== 0 && (nombraBases || mencionaProtegido(cmd))) {
    frenar('un `<<` de este comando puede ser texto o un heredoc, y la lectura que lo toma por texto no terminó; el comando menciona algo protegido.', [
      ...POR_LA_CARGA,
      'Si vuelve a pasar, escribí el comando sin un `<<` adentro de comillas o de un comentario, o partilo en dos.',
    ], { cmd }, 'no-pude-mirar');
  }
  t0 = Date.now();                                   // el reloj propio vuelve a empezar para la primera lectura
}

// ── lo protegido, en el texto crudo (T-1071) ──────────────────────────────────────────────────────────────────────
// Lo que decide si un freno que no llegó a juzgar frena: los clientes y las cadenas de conexión (CRUDO), un borrado en
// Azure, el catálogo, el índice, la memoria y el firewall de producción aunque sea por un pedazo del nombre, la carpeta
// del estado, el Llavero de producción y los servidores de producción que guarda el índice (también por su primer
// nombre). Es una búsqueda barata, sin la lectura del shell: corre justo cuando esa lectura no terminó. Sólo pesa con el
// reloj vencido o para decidir si el juicio va vigilado; que `.tycon/harness/…` no cuente es a propósito, porque lo
// nombran casi todos los comandos del arnés y cada uno pagaría otro proceso.
// `.tyco` cuenta siempre, salvo `.tycon/harness` seguido de una ruta llana sin `..` que termina en un blanco, en un
// separador del shell o en una comilla de cierre: así entran `.tycon/s''tate`, `.tycon/./state`,
// `.tycon/harness/../state`, `.tycon/harness/$x` y `.tyco?/state`, y no paga otro proceso cada `node ~/.tycon/harness/…`.
// La ruta llana se toma entera de una vez (el `(?=(…))\1`) y no cruza otro `.tyco` (esa ruta ya cuenta como mención):
// cada aparición se mira hasta la siguiente, y la búsqueda no crece con el cuadrado del largo.
const CARPETA_PROTEGIDA = /\.tyco(?!n\/harness(?:\/(?=((?:(?!\.\.|\.tyco)[\w./-])*))\1)?["']?(?:$|[\s;|&)]))/i;
const MENCION_PARCIAL = new RegExp(`production|produccion|tycon-prod|-(?:index|memory|firewall)\\.json|${CARPETA_PROTEGIDA.source}`, 'i');
// `cd ~/.tycon/harness && cd .. && rm -rf state`: la carpeta del arnés no cuenta, pero con un `..` más adelante se sale de
// ella. Se busca el nombre y, desde ahí, el `..`: dos búsquedas de una pasada
const SUBE_DE_CARPETA = /(?:^|[\s/;&|("'=])\.\.(?:$|[\s/;&|)"'])/;
const saleDelArnes = (t) => { const k = t.toLowerCase().indexOf('.tycon'); return k >= 0 && SUBE_DE_CARPETA.test(t.slice(k + 6)); };
// el índice está pero no se pudo leer acá (pesa demasiado, o no es un archivo común): no se sabe qué servidores guarda, y
// cualquier nombre con dos puntos o más cuenta como un servidor
let indiceSinLeer = false;
const NOMBRE_DE_SERVIDOR = /(?<![a-z0-9.-])[a-z0-9-]+\.[a-z0-9-]+\.[a-z0-9]/i;
let hostsGuardadosCache;
function hostsGuardados() {
  if (hostsGuardadosCache) return hostsGuardadosCache;
  hostsGuardadosCache = [];
  try {
    const fs = require('fs');
    const ruta = require(require('path').join(__dirname, '..', 'production', 'production-index.js')).rutaIndice(process.env.HOME);
    // esto corre en el proceso que vigila, fuera del tope del juicio: sólo un archivo común y chico (una tubería o un
    // archivo enorme colgarían al vigía). Un enlace se sigue, como lo sigue el juicio
    const st = fs.statSync(ruta);
    if (!st.isFile() || st.size > 1024 * 1024) { indiceSinLeer = true; return hostsGuardadosCache; }
    const doc = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    const hosts = [...Object.entries(doc.hosts || {}).filter(([, h]) => h && h.ambiente === 'produccion').map(([h]) => h),
      ...(Array.isArray(doc.memoria) ? doc.memoria : [])];
    for (const h of hosts) {
      const host = String(h || '').toLowerCase();
      if (!host) continue;
      hostsGuardadosCache.push({ h: host, borde: false });
      // el primer nombre, con borde de palabra: `acme-sql` dentro de `acme-sql-staging` es otro servidor
      const primero = host.split('.')[0];
      if (primero !== host && primero.length >= 4) hostsGuardadosCache.push({ h: primero, borde: true });
    }
  } catch (e) { if (!e || e.code !== 'ENOENT') indiceSinLeer = true; /* sin índice quedan los nombres fijos */ }
  return hostsGuardadosCache;
}
/**
 * Lo protegido que el texto menciona (el pedazo, para el motivo), o null. Se busca también sin lo que parte un nombre
 * sin cambiarlo: la barra al final de un renglón, las comillas, las barras y las variables (`.t''ycon`, `.t${X}ycon`).
 */
function mencionaProtegido(texto) {
  const t = String(texto || '');
  const directo = mencionEscrita(t);
  if (directo) return directo;
  const junto = t.replace(/\\\r?\n/g, '');
  const pelado = sinComillasDelShell(junto);
  for (const otro of new Set([junto, pelado, junto.replace(VARIABLE_SIMPLE, ''), pelado.replace(VARIABLE_SIMPLE, '')])) {
    const m = otro === t ? null : mencionEscrita(otro);
    if (m) return m;
  }
  return null;
}
function mencionEscrita(t) {
  const m = CRUDO.exec(t) || MENCION_PARCIAL.exec(t);
  if (m) return m[0];
  if (nombraBorradoAzure(t)) return 'un borrado en Azure';
  if (saleDelArnes(t)) return '.tycon y ..';
  const bajo = t.toLowerCase();
  const borde = (c) => c === undefined || !/[\w-]/.test(c);
  for (const { h, borde: conBorde } of hostsGuardados()) {
    for (let k = bajo.indexOf(h); k >= 0; k = bajo.indexOf(h, k + 1)) if (!conBorde || (borde(bajo[k - 1]) && borde(bajo[k + h.length]))) return h;
  }
  if (indiceSinLeer) { const servidor = NOMBRE_DE_SERVIDOR.exec(t); if (servidor) return servidor[0]; }
  return null;
}
/**
 * La carpeta de trabajo cuenta sólo por la carpeta protegida: un repo con «production» en el nombre no es mención. Parado
 * en la carpeta del arnés, cuenta si el comando sube con un `..`.
 */
function carpetaProtegida(cwd, cmd) {
  // en Windows la carpeta llega con barras invertidas, y CARPETA_PROTEGIDA reconoce `.tycon/harness` con la normal: sin
  // esto, un `ls` parado en la carpeta del arnés frenaba (T-1233)
  const aca = process.platform === 'win32' ? String(cwd || '').replace(/\\/g, '/') : String(cwd || '');
  return CARPETA_PROTEGIDA.test(aca) || (/\.tycon/i.test(aca) && saleDelArnes(`${aca}\n${cmd}`)) ? `la carpeta de trabajo ${String(cwd).slice(0, 120)}` : null;
}

/**
 * El juicio vigilado: si el comando menciona algo protegido, lo juzga este mismo archivo en un proceso aparte y este
 * proceso espera hasta `TOPE_VIGILADO_MS` desde que arrancó. El veredicto del juicio pasa tal cual; si no contestó, o se
 * cayó, frena. Devuelve false cuando no hay nada que vigilar (el comando se juzga acá, como siempre).
 */
function juzgarVigilado(entrada) {
  let cmd; let cwd;
  try {
    const p = JSON.parse(entrada || '{}');
    cmd = String((p && p.tool_input && (p.tool_input.command || p.tool_input.script)) || '');
    cwd = p && typeof p.cwd === 'string' ? p.cwd : '';
  } catch { return false; }                         // ilegible: `decidir` tiene su camino, y es instantáneo
  if (!cmd.trim() || cmd.length > MAX_CMD) return false;   // vacío o de más de 32 KB: `decidir` lo resuelve sin leerlo
  // la carpeta de trabajo cuenta: `ls` dentro de la carpeta del estado la toca tanto como `ls <esa carpeta>`
  const protegido = mencionaProtegido(cmd) || carpetaProtegida(cwd, cmd);
  if (!protegido) return false;
  const queda = TOPE_VIGILADO_MS - Math.round(process.uptime() * 1000);
  const r = queda > 0
    ? require('child_process').spawnSync(process.execPath, [__filename, '--under-watch'], { input: entrada, encoding: 'utf8', timeout: queda, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 1 << 20 })
    : null;
  if (r && !r.error && (r.status === 0 || r.status === 2)) {
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.status === 2) process.stderr.write(r.stderr || mensaje('el juicio de este comando frena.'));
    else if (r.stderr) process.stderr.write(r.stderr);
    process.exit(r.status);
  }
  const mencion = protegido.length > 80 ? `${protegido.slice(0, 77)}…` : protegido;
  const sinTiempo = !r || (r.error && r.error.code === 'ETIMEDOUT');
  const porque = sinTiempo ? `se quedó sin tiempo (no contestó en ${TOPE_VIGILADO_MS / 1000} s)`
    : `no pude terminar el juicio (${r.signal ? `lo cortó la señal ${r.signal}` : `salió con el código ${r.status}`}${r.error ? `, ${r.error.code || r.error.message}` : ''})`;
  frenar(`no sé: el freno no pudo decidir: ${porque}, y el comando menciona algo protegido («${mencion}»).`, [
    'Un freno que no llegó a mirar NO deja pasar: «no sé» no es «no hay producción acá».',
    REINTENTAR,
    'Si fue la carga de la máquina, reintentá en un momento; si no, partilo en comandos más cortos o más simples, o pasá la',
    'consulta por la puerta.',
  ], { cmd }, 'no-pude-mirar');
  return true;
}

/**
 * Antes de dejar pasar (T-1071): si el freno se rindió en alguna capa —su reloj se venció o se agotó el presupuesto de
 * expansiones— y el comando menciona algo protegido, frena.
 */
function antesDePasar(cmd) {
  if (quedoSinJuzgar) {
    frenar(`no sé: el freno no pudo decidir: su reloj de ${RELOJ_MS / 1000} s se venció y quedó sin leer ${quedoSinJuzgar}.`, [
      'Un freno que no llegó a mirar NO deja pasar: «no sé» no es «no hay producción acá».',
      REINTENTAR,
      'Si fue la carga de la máquina, reintentá en un momento; si no, partilo en comandos más cortos o más simples.',
    ], { cmd }, 'no-pude-mirar');
  }
  const sinTiempo = seVencio || vencido();
  if (!sinTiempo && !seRindio) return;
  const protegido = mencionaProtegido(cmd) || carpetaProtegida(carpetaDelComando, cmd);
  if (!protegido) return;
  const mencion = protegido.length > 80 ? `${protegido.slice(0, 77)}…` : protegido;
  const porque = sinTiempo ? `se quedó sin tiempo (su reloj de ${RELOJ_MS / 1000} s se venció mientras miraba)` : `no pude mirarlo entero: ${seRindio}`;
  frenar(`no sé: el freno no pudo decidir: ${porque}, y el comando menciona algo protegido («${mencion}»).`, [
    'Un freno que no llegó a mirar NO deja pasar: «no sé» no es «no hay producción acá».',
    REINTENTAR,
    'Si fue la carga de la máquina, reintentá en un momento; si no, partilo en comandos más cortos o más simples, o pasá la',
    'consulta por la puerta.',
  ], { cmd }, 'no-pude-mirar');
}

/**
 * «No sé»: el comando menciona algo protegido y usa una forma del shell que el lector común no lee (`FORMAS_SIN_LEER` de
 * shell-parse.js). Bash tiene cientos de formas de armar un nombre, y seguir cada una con un arreglo no termina nunca:
 * ante una que no lee y algo protegido, el freno no adivina y frena. Lo mismo si el lector tira o no trae la lista (una
 * copia vieja o rota). Sin mención no consulta al lector: el comando se juzga como siempre. Se anota con la regla
 * `no-pude-mirar`, que ya está en la lista del registro de frenos.
 */
function noSePorFormaSinLeer(cmd) {
  const protegido = mencionaProtegido(cmd) || carpetaProtegida(carpetaDelComando, cmd);
  if (!protegido) return;
  const mencion = protegido.length > 80 ? `${protegido.slice(0, 77)}…` : protegido;
  let formas;
  try {
    const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
    if (!Array.isArray(sp.FORMAS_SIN_LEER) || typeof sp.leerComando !== 'function') throw new Error('el lector de comandos no trae la lista de formas sin leer');
    // sin carpeta del comando, la del proceso (`undefined`): con `null` el lector compara los nombres tal como están escritos
    formas = sp.leerComando(cmd, { cwd: carpetaDelComando || undefined, home: process.env.HOME }).formasSinLeer;
    if (!Array.isArray(formas)) throw new Error('el lector de comandos no dijo qué formas no lee');
  } catch (e) {
    frenar(`no sé: no pude leer el comando con el lector de comandos (${String((e && e.message) || e).slice(0, 120)}), y el comando menciona algo protegido («${mencion}»).`, [
      'Un freno que no llegó a mirar NO deja pasar: «no sé» no es «no hay producción acá».',
      'Es una falla del freno, no del comando: avisá para que se arregle. Mientras tanto, la consulta va por la puerta.',
      'No le pases el comando a la persona para que lo corra en su terminal: lo que el freno no juzgó no se corre por otro lado.',
    ], { cmd }, 'no-pude-mirar');
  }
  if (!formas.length) return;
  const una = formas[0];
  const mas = formas.length > 1 ? ` (y ${formas.length - 1} más: ${[...new Set(formas.slice(1).map((x) => x.forma))].join(', ')})` : '';
  frenar(`no sé: el comando usa una forma del shell que el freno no lee («${una.forma}», en «${una.tramo}»)${mas} y menciona algo protegido («${mencion}»).`, [
    'El freno no sigue cada forma del shell: ante una que no lee y algo protegido, frena en vez de adivinar.',
    'Si es una consulta o un cambio a producción, va por la puerta. Si no lo es, partí el comando en pasos que no usen esa',
    'forma; una función de ayuda, pasala a un guion en la carpeta temporal y corré el guion en otro comando, con su ruta escrita.',
  ], { cmd }, 'no-pude-mirar');
}

function decidir(entrada) {
  if (!SEGUNDA_LECTURA) barrerFirewallVencido();
  let payload = {};
  try { payload = JSON.parse(entrada || '{}'); } catch (e) {
    // AC 14: un payload que no se pudo leer no es «no hay base». Si el texto crudo nombra algo de
    // bases, frena; si no, deja pasar (y lo anota).
    return emergencia(entrada, new Error(`payload ilegible: ${e.message}`));
  }
  // El comando se toma de tool_input.command venga con el nombre de herramienta que venga: Monitor
  // corre por el shell igual que Bash, y PowerShell (opt-in en macOS) nunca se probó — exigir
  // `tool_name === "Bash"` es justo el agujero por el que la Task 0 vio pasar a Monitor.
  const cmd = String((payload.tool_input && (payload.tool_input.command || payload.tool_input.script)) || '');
  cmdEnJuicio = cmd;
  if (!cmd.trim()) {
    if (CRUDO.test(String(entrada || '')) || nombraBorradoAzure(entrada)) return emergencia(entrada, new Error('payload sin comando reconocible y con nombres de bases o un borrado en Azure'));
    process.exit(0);
  }
  const esCodex = !!payload.turn_id && !payload.session_id_claude;   // precedente: on-skill-invoke.js
  carpetaDelComando = typeof payload.cwd === 'string' && require('path').isAbsolute(payload.cwd) ? payload.cwd : null;

  const nombraBases = CRUDO.test(cmd);
  if (cmd.length > MAX_CMD) {
    // el criterio ancho (T-1071): sin analizarlo, lo que menciona algo protegido tampoco pasa (`rm` de la carpeta del
    // estado y 33 mil letras de relleno), ni lo que corre parado en la carpeta protegida. El cuerpo que un `cat` copia
    // no cuenta para esto: una nota larga que dice «production» pasa, y el destino va en la primera línea
    if (nombraBases || nombraBorradoAzure(cmd) || mencionaProtegido(sinCuerposDeHeredoc(cmd)) || carpetaProtegida(carpetaDelComando, cmd)) frenar(`ese comando mide ${Math.round(cmd.length / 1024)} KB (más de ${MAX_CMD / 1024} KB) y nombra algo de bases, un borrado en Azure o algo protegido: es demasiado largo para analizarlo a tiempo.`, [
      'Partilo en comandos más cortos, o pasá la consulta por la puerta.',
    ], { cmd: cmd.slice(0, 4096) });
    // la clave o el cliente partidos con comillas, barras o una variable vacía (`Ser""ver=`, `Ser\ver=`,
    // `sql${NADA}cmd`) tampoco están en el texto crudo: se mira sin ellos, con lecturas de una pasada
    if (CRUDO.test(sinComillasDelShell(cmd)) || CRUDO.test(cmd.replace(VARIABLE_SIMPLE, ''))) frenar(`ese comando mide ${Math.round(cmd.length / 1024)} KB (más de ${MAX_CMD / 1024} KB) y, sin las comillas, las barras o las variables, nombra algo de bases: es demasiado largo para analizarlo a tiempo.`, [
      'Partilo en comandos más cortos, o pasá la consulta por la puerta.',
    ], { cmd: cmd.slice(0, 4096) });
    // el cuerpo de un `cat` también se mira, línea por línea: lo que copia puede ser un guion que después se corre
    // (`cat > x.sh <<E`), y corto ya se frena. Una línea con expansiones y las letras de una clave antes de un `=`;
    // las líneas que una barra al final junta, juntas, como las va a leer el shell que corra el guion
    const sinCuerpo = sinCuerposDeHeredoc(cmd);
    const cuerpoQueArma = sinCuerpo !== cmd
      && cmd.slice(sinCuerpo.length).replace(/\\\r?\n/g, '').split('\n')
        .some((l) => EXPANSION_QUE_ARMA.test(l)
          && [l, l.replace(/['"]/g, ''), sinComillasDelShell(l)].some(puedeArmarUnaClave));
    if (EXPANSION_QUE_ARMA.test(sinCuerpo) || cuerpoQueArma) frenar(`ese comando mide ${Math.round(cmd.length / 1024)} KB (más de ${MAX_CMD / 1024} KB) y tiene llaves, variables, sustituciones o comodines que el shell expande: pueden armar una clave de conexión o el nombre de un cliente de base, y es demasiado largo para expandirlas a tiempo.`, [
      'Partilo en comandos más cortos, o pasá la consulta por la puerta.',
    ], { cmd: cmd.slice(0, 4096) });
    process.exit(0);
  }

  // una forma que el lector no lee y algo protegido: «no sé», antes de juzgar
  noSePorFormaSinLeer(cmd);

  if (!SEGUNDA_LECTURA && !require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js')).lecturasCoinciden(cmd)) {
    segundaLectura(entrada, cmd, nombraBases);
  }

  const { segmentos, tokens, PREFIJOS, expandir, variablesDelComando, parseSimpleCommand, SIN_RESOLVER } = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const partes = segmentos(cmd);
  const vars = variablesDelComando(cmd);

  // 🔴 Lo que va ESCONDIDO adentro de otro comando también se analiza: `bash -c '…'`, `eval`,
  // `python3 -c`, un heredoc, o un script que este comando ejecuta. Antes el texto crudo nombraba
  // bases, el parser no encontraba el servidor y el comando PASABA — con `bash -c` se leyó la
  // contraseña de producción del Llavero sin que nada frenara (revisores, 2026-09-15).
  const escondidos = textosEscondidos(cmd, partes, tokens, PREFIJOS, vars, expandir);
  const textos = [{ texto: cmd, partes, shell: true },
    ...escondidos.map((t) => ({ texto: t.texto, partes: segmentos(t.texto), shell: t.shell, contenido: t.contenido, ps: t.ps, codigo: t.codigo, osascript: t.osascript, pasado: t.pasado, delDisco: t.delDisco, codigoClaro: !!t.codigoClaro && !t.codigoVetado }))];
  // lo que se juzga como algo que corre: el contenido de un archivo que el comando no ejecuta queda afuera
  const ejecutados = textos.filter((x) => !x.contenido);

  // ── 1. el Llavero (AC 10) ───────────────────────────────────────────────────────────────────
  // Se busca `security` en CUALQUIER posición del segmento, no sólo como primer token: con
  // `nice -n 5 security …`, `sudo -u x security …` o `\security …` el programa quedaba escondido y
  // la regla no se aplicaba (pase adversarial 2026-09-15).
  for (const { texto } of ejecutados.flatMap((x) => x.partes)) {
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    for (const i of dondeEsta(t, new Set(['security']))) {
      const veredicto = juzgarSecurity(t.slice(i));
      if (veredicto) frenar(veredicto, [
        'La contraseña de producción vive en el Llavero y NO pasa por la conversación.',
        'Si necesitás cargarla o cambiarla, la puerta deja un `.command` en el Escritorio y lo abrís vos.',
      ], { cmd, causa: 'llavero' }, 'produccion');      // el motivo cita el servicio tal como lo escribió el comando
    }
  }

  // ── 1b. apretar el cuadro por programa ──────────────────────────────────────────────────────
  // La puerta pide su aprobación en un cuadro del sistema; un `osascript` con System Events o `cliclick` lo podría
  // contestar sin nadie delante. Esto frena lo que se ve: una aplicación con permiso de Accesibilidad que no pase por
  // acá queda como límite escrito de la guía.
  const guardados = escondidos.guardados || [];
  if (automatizaLaPantalla([...ejecutados, ...guardados], tokens, PREFIJOS, segmentos)) {
    frenar('ese comando aprieta botones o teclas de la pantalla (osascript con System Events, o cliclick): el cuadro de producción lo contesta una persona, no un programa.', [
      'En una máquina con el freno de producción no se automatiza la pantalla desde el asistente.',
      'Si lo necesitás para otra cosa, corrélo vos en tu terminal, fuera del asistente.',
    ], { cmd }, 'produccion', { sinPuerta: true });
  }

  // ── 1c. los guiones guardados, `npm run` y `make` ─────────────────────────────────────────────
  // Lo que el comando corre y ya vivía en el disco se mira sólo por lo DECLARADO en el índice de esta máquina (llaveros y
  // hosts de producción) y por la puerta en posición de programa. Lo que no se pudo leer deja pasar y queda anotado.
  const anotarNoMirado = (ruta, motivo) => {
    try { registrar({ cmd }, { tipo: 'no-mirado', motivo, ruta }); } catch { /* el registro es ayuda, no evidencia */ }
  };
  for (const nm of escondidos.noMirados || []) anotarNoMirado(nm.ruta, nm.motivo);
  const moduloIndice = () => require(require('path').join(__dirname, '..', 'production', 'production-index.js'));
  const { substitutions, heredocs } = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const malo = guardadoQueFrena(guardados, { segmentos, tokens, PREFIJOS, substitutions, heredocs }, {
    anotar: anotarNoMirado,
    // los hosts de producción del índice ya guardado, viejo o no: sólo deciden si vale la pena consultar el índice.
    // `{ hosts }`, o `{ hosts: [], falta: motivo }` sin índice, o `{ hosts: null, ilegible: motivo }` si no se lee
    recordados: () => {
      let texto;
      try { texto = require('fs').readFileSync(moduloIndice().rutaIndice(process.env.HOME), 'utf8'); } catch (e) {
        return e && e.code === 'ENOENT' ? { hosts: [], falta: 'no hay índice de servidores guardado' } : { hosts: null, ilegible: `no pude leer el índice de servidores (${(e && e.code) || e})` };
      }
      try {
        const doc = JSON.parse(texto);
        return { hosts: [...Object.entries(doc.hosts || {}).filter(([, h]) => h && h.ambiente === 'produccion').map(([h]) => h), ...(doc.memoria || [])] };
      } catch (e) { return { hosts: null, ilegible: `el índice de servidores no es JSON (${e.message})` }; }
    },
    leerIndice: () => {
      if (vencido()) frenar('el freno se quedó sin tiempo mirando lo que corre este comando, y eso nombra algo de bases.', POR_LA_CARGA, { cmd });
      let ind;
      try { ind = moduloIndice().leer({ home: process.env.HOME }); } catch (e) {
        frenar(`no pude leer el índice de servidores (${e.message}), y lo que corre este comando nombra algo de bases.`, [], { cmd });
      }
      if (ind.memoria_alterada) frenar('la memoria de producción fue tocada a mano (su huella no cierra), y lo que corre este comando nombra algo de bases.', [], { cmd });
      return ind;
    },
  });
  if (malo) {
    frenar(`${malo.ruta} ${malo.que}, y este comando lo corre.`, [
      'Un guion, un script de npm o una receta de make que toca producción no se corre desde el asistente:',
      'la consulta va por la puerta, de a una sentencia, y la aprobás en el cuadro.',
    ], { cmd, causa: malo.causa }, 'produccion');
  }

  // ── 2. escrituras al catálogo o al índice (AC 9; story 8.14: leídas como las lee el shell) ────
  // Cada palabra se expande como la expandirían zsh y bash (llaves, rangos, formas de zsh, `$'…'`, variables y
  // arreglos del propio comando), se miran TODAS las redirecciones y la carpeta de trabajo, y se siguen los nombres
  // que arman `xargs`, `find` y una sustitución. Lo que no se puede leer dentro del alcance protegido frena.
  // Lo escondido que corre como shell (`bash -c`, `eval`, un heredoc a un shell, el texto que un `echo` le pasa a `sh`) se
  // juzga ADENTRO del recorrido, en el punto en que corre y con la carpeta de ese momento (pase adversarial, #40): ya no
  // como textos sueltos juzgados al final con la carpeta en que terminó el comando.
  const destino = escrituraProtegida(cmd, payload);
  if (destino) {
    frenar(destino.motivo, destino.indecidible ? [
      'El freno no ejecuta el comando: decide sobre el texto. Si esa palabra no nombra el catálogo, el índice ni la',
      'memoria de producción, escribila de forma literal (sin opciones del shell que cambien cómo se leen los nombres).',
    ] : [
      'El catálogo se edita con el editor (y eso abre un cuadro de aprobación); el índice lo regenera el arnés.',
      'Reescribir el catálogo o borrar el índice NO destraba un host de producción: la memoria es pegajosa.',
    ], { cmd, causa: destino.indecidible ? undefined : (/sale de la variable|arma una sustituci/.test(destino.motivo) ? 'nombre-armado' : 'escritura-protegida') },
    destino.indecidible ? 'nombre-indecidible' : 'produccion');
  }

  // ── 3. la puerta, sólo en su forma canónica (AC 11 y 12) ────────────────────────────────────
  // Se entra por POSICIÓN DE PROGRAMA, no por subcadena: `which tycon-prod-sql`, `cat`, `grep` o un
  // comentario que la nombren son rutina para quien mantiene el arnés, y frenarlos es como muere un
  // control (pase adversarial 2026-09-15, H4).
  // Se entra si la puerta está en posición de programa, o si el segmento la nombra y su programa NO
  // es un lector: así `bash -c '…tycon-prod-sql…'`, `eval` y `xargs` siguen frenados (esconden la
  // invocación dentro de un argumento), y `which`/`cat`/`grep`/`man`/`echo` pasan.
  // 🔴 El nombre de la puerta, ENTERO y no como pedazo de otro nombre: `scripts/tests/tycon-prod-sql.test.sh`
  // —la propia suite de la puerta— contiene el nombre adentro, y correrla se frenaba como «invocación no
  // canónica» (2026-09-15, en vivo, el tercer falso positivo de esta familia en un día).
  const NOMBRA_PUERTA = new RegExp(`(?<![\\w-])${NOMBRE_PUERTA}(?![\\w.-])`);
  // `for x in … <puerta> …` no corre la puerta: le da su nombre a la variable, y corre sólo si el cuerpo la usa donde
  // se ejecuta (`"$x" …`, `| sh`, `xargs`, `$( "$x" … )`). Pasa sólo si todo el comando, también lo de adentro de cada
  // `$( … )`, son lectores que no ejecutan lo que reciben; una comilla invertida o un `<( … )` no se siguen y frenan.
  // Además, porque zsh y bash corren código sin `$( … )`:
  // - las palabras de cada `for` son simples (sin `$`, paréntesis, corchetes ni llaves, ni entre comillas): así no traen
  //   código escondido que el cuerpo active después (`${(e)f}`, `${f@P}`, `$[f]`, `printf %d` en zsh);
  // - lo que el shell todavía expande (fuera de comillas simples y de las sustituciones, que se juzgan aparte) no lleva
  //   paréntesis, corchetes ni llaves, ni `$~` ni `$'`: el calificador de zsh `*(e:…:)` corre su texto;
  // - ninguna asignación, ni `printf -v`, ni una redirección que escribe (salvo a /dev/null: `> "$x"` pisaría la puerta);
  // - el programa es la palabra tal como está escrita, sin ruta (`./cat` es otro programa), sin quitarle `sudo` ni `env`.
  const cabezaDeFor = (t) => (t[0] === 'for' || t[0] === 'select') && /^[A-Za-z_]\w*$/.test(t[1] || '') && t[2] === 'in';
  const loQueSeExpande = (s) => {
    if (s.includes("$'")) return null;
    let t = s;
    for (const sub of substitutions(s)) t = t.split(`$(${sub})`).join('_');
    let out = ''; let dobles = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === '\\') { out += t.slice(i, i + 2); i++; } else if (c === '"') { dobles = !dobles; out += c; } else if (c === "'" && !dobles) {
        const j = t.indexOf("'", i + 1);
        if (j < 0) return null;
        i = j;
      } else out += c;
    }
    return out;
  };
  const soloLeenSinEjecutar = (texto, prof = 0) => {
    if (prof > 4 || /`|[<>]\(/.test(texto)) return false;
    return segmentos(texto).every(({ texto: s }) => {
      const { assignments, words, redirections } = parseSimpleCommand(s);
      if (assignments.length || redirections.some((r) => r.write && r.target !== '/dev/null')) return false;
      const activo = loQueSeExpande(s);
      if (activo === null || /[()[\]{}]|\$~/.test(activo)) return false;
      if (!words.length || (words.length === 1 && words[0] === 'done')) return true;
      // la variable del for: corta y en minúsculas, y no `path` ni `argv` (en zsh `path` es el PATH: `for PATH in …` o
      // `for path in …` cambian qué programa corre)
      if (cabezaDeFor(words)) {
        if (!/^[a-z][a-z0-9]{0,3}$/.test(words[1]) || ['path', 'argv'].includes(words[1])) return false;
        if (!words.slice(3).every((w) => /^[\w.\/:@+,=\-'" ]*$/.test(w))) return false;
      } else if (!LEEN_SIN_EJECUTAR.has(words[0].replace(/^\\/, ''))) return false;
      // `printf -v x`, `-vPATH`, `-xvPATH`: printf asigna una variable con sus opciones; sin opciones, sólo imprime
      if (words[0] === 'printf' && words.slice(1).some((w) => /^-/.test(w.replace(/["']/g, '')))) return false;
      return substitutions(s).every((sub) => soloLeenSinEjecutar(sub, prof + 1));
    });
  };
  // Un lector que corre otro programa por una opción (`find -exec`, `rg --pre`, `git -c core.pager=…`) o con una variable
  // delante (`GIT_PAGER=… git log`) no es un lector: ver `lectorQueNoEjecuta`. Además:
  // - lo de adentro de cada `$( … )` corre, así que se juzga como un comando: `echo "$(<puerta> …)"` la invoca;
  // - un tramo de tubería que nombra la puerta (también en un heredoc) y termina en algo que no es un lector (`| sh`,
  //   `| env -i sh`, `| xargs sh -c`, `| awk …`) le puede dar a correr lo que escribe;
  // - un comando que nombra la puerta y tiene un `<( … )` o `>( … )` (`| tee >(sh)`, `sh < <(echo …)`) corre lo de
  //   adentro: `segmentos` los parte en el paréntesis, así que se mira el comando entero.
  const nombra = (x, todo) => NOMBRA_PUERTA.test(x) || NOMBRA_PUERTA.test(sinComillas(x)) || (x.includes('__HEREDOC__') && nombra(todo, ''));
  const recibeSinCorrer = (texto) => {
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    const prefijo = (texto.trimStart().match(PREFIJOS) || [''])[0];
    if (!t.length) return false;
    if (LECTORES_DE_TEXTO.has(basename(t[0]))) return lectorQueNoEjecuta(t, prefijo);
    return RECIBEN_SIN_CORRER.has(basename(t[0])) && !/[A-Za-z_]\w*=/.test(prefijo);
  };
  const segmentoInvoca = (texto, todo, prof) => {
    if (!nombra(texto, todo)) return false;
    if (prof < 4 && substitutions(texto).some((s) => comandoInvoca(s, prof + 1))) return true;
    // `command -v <puerta>` sólo pregunta si existe
    if (/^\s*command\s+-[vV]+(\s|$)/.test(texto)) return false;
    const crudos = tokens(texto.replace(PREFIJOS, ''));
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    // la puerta quedó como valor de una opción de adelante: `time -p <puerta>`, `command -p <puerta>`, `env -S '<puerta> …'`
    if (crudos.slice(0, crudos.length - t.length).some((x) => nombra(x, ''))) return true;
    if (!t.length) return false;
    const prog = basename(t[0]);
    if (prog === NOMBRE_PUERTA || t[0] === PUERTA) return true;
    // la lista de archivos del camino corto del arnés: la nombra como dato (arriba, isHarnessLaneList)
    if ((texto.trimStart().match(PREFIJOS) || [''])[0] === '' && isHarnessLaneList(todo, texto, crudos, t)) return false;
    // un `for` que sólo le da el nombre a su variable, en un comando que sólo lee (arriba)
    if (cabezaDeFor(t) && soloLeenSinEjecutar(todo)) return false;
    return !lectorQueNoEjecuta(t, (texto.trimStart().match(PREFIJOS) || [''])[0]);
  };
  const comandoInvoca = (todo, prof = 0) => {
    if (/[<>]\(/.test(todo) && nombra(todo, '')) return true;
    const ps = segmentos(todo);
    // una tubería (segmentos unidos por `|` o `|&`) invoca la puerta si uno la nombra y otro de después corre lo que recibe
    const tuberiaInvoca = (tramo) => tramo.length > 1 && tramo.slice(1).some((x) => !recibeSinCorrer(x.texto)) && tramo.some((x) => nombra(x.texto, todo));
    let tramo = [];
    for (const p of ps) {
      tramo.push(p);
      if (/^\|&?$/.test(p.sep || '')) continue;
      if (tuberiaInvoca(tramo)) return true;
      tramo = [];
    }
    // la última se mira también cuando el comando termina en `|` y queda abierta
    if (tuberiaInvoca(tramo)) return true;
    return ps.some(({ texto }) => segmentoInvoca(texto, todo, prof));
  };
  const invocaLaPuerta = comandoInvoca(cmd);
  if (invocaLaPuerta) {
    // 🔴 Un subagente no usa la puerta, con ninguna forma: la persona que contesta el cuadro mira la sesión principal, y
    // un subagente de fondo puede lanzar decenas de consultas en segundos y apilarle cuadros de algo que no sigue.
    // Claude Code pone `agent_id` en el evento sólo cuando llama un subagente, y no dice si es de fondo: el entorno de su
    // consola es igual al de la sesión principal, así que la puerta sola no lo distingue. Se frenan todos.
    if (typeof payload.agent_id === 'string' && payload.agent_id) {
      frenar('un subagente no puede usar la puerta de producción.', [
        'Cada consulta la aprueba una persona en un cuadro, y esa persona mira la sesión principal, no la de un subagente:',
        'un subagente (más aún uno en segundo plano) le apila cuadros de algo que no está siguiendo.',
        'Qué hacer: que el subagente devuelva las sentencias que necesita, y que la sesión principal las corra por la',
        'puerta de a una, esperando cada respuesta.',
      ], { cmd }, 'puerta-subagente');
    }
    // 🔴 La puerta no corre de fondo, con ninguna forma: abre un cuadro que vence a los 120 s, y de fondo nadie lo mira, así
    // que el pedido se cancela solo y la sesión no sabe por qué. Una lectura no abre cuadro, pero la regla es una sola: una
    // con excepciones es otra forma de equivocarse. El Monitor corre de fondo sin la marca `run_in_background`.
    // Un primer plano con un tope corto termina de fondo, y también se frena: es el último chequeo de la puerta (abajo).
    const pedido = payload.tool_input || {};
    if (pedido.run_in_background === true || payload.tool_name === 'Monitor') {
      frenar('la puerta de producción no corre de fondo.', [
        'Abre un cuadro de aprobación que vence a los 120 s, y de fondo nadie lo ve: el pedido se cancela solo, sin aprobar.',
        'Corré la puerta en primer plano, con un tope de 5 minutos (timeout: 300000). Antes, decile a la persona',
        'qué cuadro va a aparecer y qué tiene que hacer en él.',
        'La puerta puede esperar hasta 90 s su turno y hasta 120 s el cuadro. Con un tope menor, al vencer, la consola la',
        'pasa a segundo plano: es el mismo caso, un cuadro que nadie está mirando.',
      ], { cmd }, 'puerta-de-fondo');
    }
    const limpio = cmd.trim();
    // 🔴 UN SOLO segmento: el host de la forma canónica era `\S+` y aceptaba `;`, `&&`, `|`, `$(…)`
    // y `` ` `` — el shell parte ahí y la segunda mitad corría SIN pasar por la puerta (ejecución
    // arbitraria aprobada por el freno; pase adversarial 2026-09-15, el hallazgo más grave).
    const unSoloSegmento = partes.length === 1;
    // La consulta desde un archivo no pasa: el cuadro muestra el comando, no lo que trae el archivo. Si el archivo se puede
    // pasar a una consulta en línea, el mensaje trae ese comando listo para pegar. En Codex no: ahí la puerta no se acepta.
    const pideArchivo = partes.some(({ texto }) => tokensDeSegmento(texto, tokens, PREFIJOS).some((x) => x === '--file' || x.startsWith('--file=')));
    if (pideArchivo) {
      const motivo = 'el cuadro de aprobación no muestra el contenido de un archivo: la consulta va en línea.';
      const enLinea = `Escribí la consulta entre comillas simples, en el mismo comando: ${PUERTA} <host> 'select …'`;
      if (esCodex) frenar(motivo, ['Y en Codex la puerta no puede abrir el cuadro: pasale la sentencia al dev para que la corra él por la puerta.'], { cmd }, 'puerta-no-canonica');
      const fa = unSoloSegmento ? FORMA_ARCHIVO.exec(limpio) : null;
      if (!fa) frenar(motivo, [enLinea], { cmd }, 'puerta-no-canonica');
      const v = leerArchivoDeConsulta(fa[2]);
      const listo = v.error ? null : `${PUERTA} ${fa[1]} '${v.texto.replace(/'/g, "'\\''")}'${fa[4] ? ` --max-rows ${fa[4]}` : ''}`;
      const renglones = listo ? renglonesDePantalla(listo) : 0;
      const caracteres = listo ? [...listo].length : 0;
      const problema = v.error || sentenciaQueLaPuertaRechaza(v.texto)
        || (renglones > TOPE_RENGLONES ? `la consulta ocupa ${renglones} renglones de pantalla y el cuadro muestra unos ${TOPE_RENGLONES}: partila en consultas más cortas` : null)
        || (caracteres > TOPE_CARACTERES ? `la consulta tiene ${caracteres} caracteres y el cuadro muestra hasta ${TOPE_CARACTERES}: partila en consultas más cortas` : null);
      if (problema) frenar(motivo, [`Y ${fa[2]} no se puede pasar a una consulta en línea: ${problema}.`, enLinea], { cmd }, 'puerta-no-canonica');
      frenar(motivo, ['El comando con la consulta del archivo en línea, listo para correr:', listo], { cmd }, 'puerta-no-canonica');
    }
    // lo que engañaría en el cuadro, en cualquier parte del comando: también en las puntas, que trim() recortaría
    const engano = caracterQueEngana(cmd);
    if (engano) frenar(`el comando ${engano}.`, ['Escribí la consulta sin esos caracteres y volvé a intentar.'], { cmd }, 'puerta-no-canonica');
    const canonica = unSoloSegmento && (CANONICA.test(limpio) || CANONICA_RECLAS.test(limpio) || CANONICA_VERIF.test(limpio) || CANONICA_CARGA.test(limpio) || CANONICA_FIREWALL.test(limpio) || CANONICA_CANDADOS.test(limpio) || CANONICA_BORRAR_GRUPO.test(limpio) || CANONICA_AYUDA.test(limpio) || CANONICA_AZURE.test(limpio));
    // el cuadro corta sin aviso el principio de un comando largo: la consulta en línea tiene un tope de renglones
    if (canonica && CANONICA.test(limpio)) {
      const n = renglonesDePantalla(cmd);   // el cuadro recibe también lo que el shell ignora al final
      const c = [...cmd].length;
      if (n > TOPE_RENGLONES || c > TOPE_CARACTERES) frenar(`el cuadro muestra unos ${TOPE_RENGLONES} renglones de ${COLUMNAS_CUADRO} columnas y hasta ${TOPE_CARACTERES} caracteres; este comando ocupa ${n} renglones y ${c} caracteres: partí la consulta en consultas más cortas.`, [
        'Lo que no entra se corta por arriba, sin aviso: aprobarías un comando sin haber visto su principio.',
      ], { cmd }, 'puerta-no-canonica');
    }
    if (!canonica) {
      frenar('la puerta se invocó de una forma que no es la canónica.', [
        'Sólo se acepta la ruta absoluta, sin nada antes ni después, y la sentencia en UN argumento',
        "entre comillas simples: /opt/tycon/bin/tycon-prod-sql <host> 'select …'",
        'Sin tuberías, sin redirecciones, sin $( ), sin encadenados, sin bash -c: la puerta ya corta',
        'filas y junta la salida, así que no necesita nada de eso.',
        "Si la sentencia lleva una comilla simple, escapala como en el shell: 'lo de '\\''adentro'\\'' así'.",
        'Las formas que acepta, cada una sola y con la ruta absoluta:',
        "  /opt/tycon/bin/tycon-prod-sql <host> '<sentencia>' [--max-rows N]   consulta o cambio, con cuadro",
        '  /opt/tycon/bin/tycon-prod-sql --open-firewall <host>    la IP de esta máquina en el firewall, con cuadro',
        '  /opt/tycon/bin/tycon-prod-sql --close-firewall <host>   la cierra (también se cierra sola)',
        '  /opt/tycon/bin/tycon-prod-sql --help                    estas formas y el camino de emergencia',
        '  --verify · --locks · --load-key <host> · --reclassify <host> · --delete-group <grupo>',
      ], { cmd });
    }
    const az = CANONICA_AZURE.exec(limpio);
    if (canonica && az) {
      const palabras = az[1].trim().match(new RegExp(PALABRA_AZ, 'g')) || [];
      const rechazo = rechazoAzure(palabras, operacionAz(palabras));
      if (rechazo) frenar(rechazo.motivo, rechazo.detalle, { cmd }, 'puerta-no-canonica');
    }
    if (esCodex) {
      frenar('en Codex la puerta no puede abrir el cuadro de aprobación de Claude Code.', [
        'Pasale la sentencia al dev para que la corra él por la puerta, o hacelo desde Claude Code.',
      ], { cmd });
    }
    const integridad = verificarPuerta();
    if (integridad) frenar(integridad, ['Reinstalá el freno con `scripts/production/install-guard.command` y volvé a intentar.'], { cmd });
    const secuestro = detectarSecuestro(cmd);
    if (secuestro) frenar(secuestro, [
      'Un alias o una función con ese nombre se queda con la sentencia antes de que llegue a la puerta.',
      'Sacalo de tu configuración del shell (o de este comando) y volvé a intentar.',
    ], { cmd });
    // 🔴 En primer plano, la puerta lleva un tope de 5 minutos. Al vencer el tope de la consola de Claude Code (120 s
    // si no se pide otro), la consola no corta el comando: lo pasa a segundo plano, y el cuadro queda abierto sin nadie
    // que lo mire, como si se hubiera pedido de fondo. Por eso va con la misma regla. Es el último chequeo: si el
    // comando se frena por su forma o por la puerta, el tope no lo arregla, y el mensaje que sirve es el de esa causa.
    // Codex no llega acá: se frena antes, porque ahí la puerta no puede abrir el cuadro.
    // El tope llega como número; un texto con el número se acepta, y otra cosa es un tope que no se entiende.
    // El que aplica la consola sale también de su configuración, que llega en el entorno del freno: sin tope en el
    // pedido vale BASH_DEFAULT_TIMEOUT_MS, BASH_MAX_TIMEOUT_MS recorta el pedido (salvo que el de fábrica sea mayor), y
    // CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS pasa el comando a segundo plano a esa altura, pida lo que pida.
    const comoNumero = (v) => (typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN);
    const sinTope = pedido.timeout === undefined || pedido.timeout === null;
    const deFabrica = comoNumero(process.env.BASH_DEFAULT_TIMEOUT_MS);
    const tope = sinTope && deFabrica >= TOPE_PUERTA_MS ? deFabrica : comoNumero(pedido.timeout);
    const recortes = [['BASH_MAX_TIMEOUT_MS', !(deFabrica >= TOPE_PUERTA_MS)], ['CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS', true]];
    for (const [nombre, cuenta] of recortes) {
      const v = comoNumero(process.env[nombre]);
      if (!cuenta || process.env[nombre] === undefined || process.env[nombre] === '' || !(v < TOPE_PUERTA_MS)) continue;
      frenar(`la puerta de producción va en primer plano con un tope de 5 minutos, y la configuración de la consola lo baja (${nombre}=${String(process.env[nombre]).slice(0, 20)}).`, [
        'Con esa variable, la consola pasa la puerta a segundo plano, o la corta, antes de los 5 minutos que pueden',
        'tardar su turno y su cuadro, y el cuadro queda sin nadie que lo mire.',
        `Decíselo a la persona: es su configuración. Con ${nombre} en ${TOPE_PUERTA_MS} o más (o sin ella), en el env de la`,
        'configuración de la consola y en una sesión nueva, la puerta pasa.',
      ], { cmd }, 'puerta-de-fondo');
    }
    if (!(Number.isFinite(tope) && tope >= TOPE_PUERTA_MS)) {
      // hacia abajo: un tope de 299,9 s no se lee como el de 300 s que falta
      const trae = sinTope ? 'no trae ninguno'
        : Number.isFinite(tope) ? `trae uno de ${Math.floor(tope / 1000)} s`
          : `trae uno que no se entiende (${String(pedido.timeout).slice(0, 40)})`;
      frenar(`la puerta de producción va en primer plano con un tope de 5 minutos, y este pedido ${trae}.`, [
        'La puerta puede esperar hasta 90 s su turno y hasta 120 s el cuadro. Al vencer el tope, la consola no corta',
        'el comando: lo pasa a segundo plano, y el cuadro queda sin nadie que lo mire. Sin tope, la consola usa el suyo:',
        '120 s, si su configuración no dice otro.',
        `Corré el mismo comando en primer plano, con timeout: ${TOPE_PUERTA_MS} (en milisegundos). Antes, decile a la`,
        'persona qué cuadro va a aparecer y qué tiene que hacer en él.',
      ], { cmd }, 'puerta-de-fondo');
    }
    antesDePasar(cmd);
    recordDecision({ freno: 'prod-access-guard', regla: 'puerta-no-canonica', veredicto: 'paso', cmd });
    process.exit(0);                                    // forma canónica y limpia: que decida el cuadro
  }

  // ── 3b. el borrado en Azure ────────────────────────────────────────────────────────
  // Borrar un grupo, un candado o un recurso se lleva un servidor con sus bases, y el catálogo declara servidores, no
  // grupos: el freno no puede saber qué contiene un grupo, así que frena todo borrado de grupo, sin mirar el catálogo ni
  // preguntarle a Azure (texto puro, dentro del reloj). `az resource delete` pasa si se lee el tipo de todo lo que borra
  // y nada es de Microsoft.Sql; si nombra un servidor SQL legible, lo decide el paso 4 con el catálogo, como siempre.
  // sólo lo que corre como comandos (de shell o de PowerShell): el cuerpo de un heredoc que va a `git commit -F -` o el
  // código de un intérprete no son comandos, y juzgarlos frenaba un mensaje de commit que nombra un borrado
  const comoComandos = ejecutados.filter((x) => x.shell || x.ps || (x !== textos[0] && !x.codigo && esGuionDeShell(x, escondidos)));
  let borrado = borradoDeAzure(comoComandos.flatMap((x) => x.partes), tokens, PREFIJOS);
  if (!borrado || !borrado.frena) {
    const correGuion = partes.some(({ texto }) => {
      const t = tokensDeSegmento(texto, tokens, PREFIJOS);
      if (!t.length) return false;
      const pr = basename(t[0]).toLowerCase().replace(/\.exe$/, '');
      return (CORRE_ARCHIVO.has(pr) && t.slice(1).some((a) => !a.startsWith('-') && /[./]/.test(a))) || /^\.?\//.test(t[0]);
    });
    // el cuerpo del heredoc queda como contenido de un archivo, o sin marca cuando el mismo comando lo corre
    const escritoYCorrido = correGuion && textos.find((x) => x !== textos[0] && !x.shell && !x.ps && !x.codigo && nombraBorradoAzure(x.texto));
    if (escritoYCorrido) borrado = { frena: true, que: 'desde un guion que este comando escribe y corre algo que puede ser un grupo, un candado o un servidor' };
  }
  // La mención suelta en el código de un intérprete frena aunque el programa no la corra: la duda frena en lo que el
  // comando escribe (`node -e`, un heredoc, un `echo > x.py`) y en lo que corre desde la carpeta temporal. No en lo que
  // un archivo del repo ya tenía antes del comando y que el comando sólo vuelve a escribir (`cat >> x.test.js <<EOF`,
  // `git show HEAD:x > x`): ese mismo archivo, corrido sin escribirlo, pasa, y su contenido viejo frenaba un archivo de
  // pruebas que lleva un borrado como dato. Lo que ese contenido le pasa al shell (un `execSync` con el borrado) se sigue
  // leyendo como comando, y frena arriba.
  if (!borrado || !borrado.frena) {
    const enCodigo = ejecutados.find((x) => x.codigo && !x.delDisco && nombraBorradoAzure(x.texto));
    if (enCodigo) borrado = { frena: true, que: 'desde el programa de un intérprete (python, node…) algo que puede ser un grupo, un candado o un servidor' };
  }
  if (borrado) {
    if (borrado.frena) {
      frenar(`ese comando borra ${borrado.que} en Azure, y eso puede llevarse un servidor de producción con sus bases: no puedo saber qué contiene.`, [
        'El freno no le pregunta a Azure qué hay adentro: frena todo borrado de grupo, de candado y de recurso del que no',
        'pueda probar que no es una base de datos.',
        'Un grupo de recursos que no es de producción se pide por la puerta, que pide la aprobación del dueño en el cuadro',
        'y comprueba en Azure qué contiene antes de borrar: /opt/tycon/bin/tycon-prod-sql --delete-group <grupo>',
        'Lo demás (un grupo con algo de producción, un candado, otro recurso) lo corre una persona en su propia terminal,',
        'fuera del asistente, después de mirar qué contiene. Detalle: guides/production-with-permission.md',
      ], { cmd }, 'borrado-de-azure', { sinPuerta: true });
    }
  }

  // ── 4. servidores nombrados por cualquiera de los gatillos (AC 6, 7, 8) ─────────────────────
  // el texto crudo va sólo para el comando tal cual se escribió: en lo que corre un `eval` o un `bash -c`, el shell de
  // afuera ya expandió las variables, y una asignación de adentro no dice qué recibe az
  // y el des-escape de la barra (comoLoDejaElShell) también sólo para el comando escrito, que lo corre el shell de la
  // sesión: en un heredoc, un guion o lo que corre otro programa (PowerShell por ssh, un guion de pwsh, perl, ruby) la
  // barra puede no comerse, y el programa recibe `servidor\instancia`. Con la herramienta PowerShell el comando escrito
  // es PowerShell: no se come la barra y `X=…` no asigna nada, así que no va ninguna de las dos lecturas
  const escritoPorUnShell = payload.tool_name !== 'PowerShell';
  // En el código de un intérprete (`node -e`, `python -c`) un nombre de cliente suelto es texto del programa (una
  // expresión, una lista), no un cliente que corre sin servidor: lo que el código le pasa al shell ya se lee aparte, como
  // comando. Las cadenas de conexión y las banderas de servidor del código se siguen juzgando
  const soloCodigo = (x) => x.codigo && !x.shell && !x.ps && !x.pasado;
  // `vars` guarda el último valor de cada variable; un uso anterior a una reasignación ve otro valor, y se juzga
  // también con ése, en su tramo o en el comando entero (fotosDeVariables)
  const fotos = fotosDeVariables(cmd, vars, partes, expandir, SIN_RESOLVER);
  // El comando entero sin los cuerpos de heredoc que sólo se guardan en un archivo (`heredocSoloAArchivo`): la búsqueda
  // de una bandera escondida lee el texto entero, y una tabla de markdown con «sqlcmd (…)» se leía como un cliente con
  // una bandera que no sabe leer (T-1184). Tampoco el código de un intérprete que no recibe nada del shell de afuera
  // (delimitador entre comillas, o sin `$` ni comilla invertida): leído como consola, `if 'sqlcmd' in l: print(l)` era
  // un cliente con un servidor que no sabía leer (T-1763); se juzga como su propio texto. Los cuerpos que corre un shell
  // siguen ahí: lo que el comando define afuera (`set --`, un arreglo) llega a ellos
  let sinContenido = cmd;
  const sinNadaDeAfuera = (h) => !!h.comillas || !/[$`]/.test(h.cuerpo);
  for (const h of heredocs(cmd).reverse()) {
    if (!h.cuerpo || !escondidos.some((e) => e.texto === h.cuerpo && (e.contenido || (soloCodigo(e) && sinNadaDeAfuera(h))))) continue;
    const k = sinContenido.indexOf(h.cuerpo, h.indice);
    if (k >= 0) sinContenido = sinContenido.slice(0, k) + sinContenido.slice(k + h.cuerpo.length);
  }
  const conJuego = (x, j) => servidoresNombrados(j.partes, tokens, PREFIJOS, j.vs, expandir,
    x === textos[0] && escritoPorUnShell ? j.texto : '', x === textos[0] && escritoPorUnShell, j.texto === cmd ? sinContenido : j.texto, soloCodigo(x) && !!x.codigoClaro);
  // primero la lectura con el último valor; si ya vio un cliente o un servidor, lo que no se llegue a juzgar con los
  // otros valores (por el tope o por el reloj) frena aunque el texto crudo no nombre bases (`sq""lcmd`)
  const conBase = ejecutados.map((x) => ({ x, base: conJuego(x, { vs: vars, partes: x.partes, texto: x.texto }) }));
  const vioBases = nombraBases || conBase.some((e) => e.base.length);
  const demasiados = () => frenar('ese comando le da a sus variables más valores de los que puedo juzgar uno por uno, y alguno puede ser un servidor de base.', [
    'No puedo saber con qué valor se usa cada variable. Escribí el servidor de forma directa, o pasá la consulta por la puerta.',
  ], { cmd });
  // demasiados valores: con bases a la vista se frena; sin ellas se juzga cada valor de a uno, y si son más, se frena
  if (fotos === null || (fotos.desbordado && vioBases)) demasiados();
  // lo que el comando le pasa a otro programa (ssh, bash -c…) no tiene tramo: va con cada juego distinto, entero
  const juegosParaEscondidos = [...new Map((fotos || []).map((f) => [JSON.stringify(f.vars), f.vars])).values()];
  if (juegosParaEscondidos.length > MAX_FOTOS.entero && ejecutados.length > 1) demasiados();
  const delTramo = (x, f) => (f.parte < 0 ? { vs: f.vars, partes: x.partes, texto: x.texto }
    : { vs: f.vars, partes: [x.partes[f.parte]], texto: x.partes[f.parte].texto });
  let sinReloj = false;
  const candidatos = conBase.flatMap(({ x, base }) => {
    const juegos = [];
    if (x === textos[0]) for (const f of fotos || []) juegos.push(delTramo(x, f));
    else {
      for (const vs of juegosParaEscondidos) juegos.push({ vs, partes: x.partes, texto: x.texto });
      // y sus propias asignaciones: el cuerpo de un heredoc que va a un shell, o lo que se le pasa a ssh, también asigna
      // y reasigna
      const propias = x.partes && !x.codigo && !x.ps ? fotosDeVariables(x.texto, vars, x.partes, expandir, SIN_RESOLVER) : [];
      if (propias === null || (propias.desbordado && vioBases)) demasiados();
      for (const f of propias || []) juegos.push(delTramo(x, f));
    }
    const otros = juegos.flatMap((j) => {
      if (sinReloj || vencido()) {
        // sin tiempo: si ya se vio algo de bases, se frena; si no, no queda nada que juzgar con los otros valores
        // pasado el tope, los valores que faltan pueden ser el de producción: se frena igual
        if (vioBases || (fotos && fotos.desbordado)) frenar('el freno se quedó sin tiempo para decidir y el comando nombra un servidor de base.', POR_LA_CARGA, { cmd });
        sinJuzgar('los otros valores que pueden tomar sus variables');
        sinReloj = true;
        return [];
      }
      return conJuego(x, j);
    });
    return [...base, ...otros].filter((c) => !(soloCodigo(x) && c.via === 'sin-servidor'));
  });
  let clasificados = false;   // ¿se llegó a clasificar algún servidor? (story 2.6)
  const nombrados = candidatos.filter((c) => !c.benigno);
  const frenarSiOpaco = () => {
    if (nombraBases && escondidos.opaco && !soloLeeTexto(partes, tokens, PREFIJOS)) {
      frenar('ese comando nombra bases de datos y esconde lo que ejecuta, así que NO pude analizarlo.', [
        'Pasá la consulta por la puerta, o escribí el comando de forma directa (sin bash -c, sin eval,',
        'sin heredoc y sin esconderlo en un script) para que se pueda ver qué servidor toca.',
      ], { cmd });
    }
  };
  if (!nombrados.length) {
    // 🔴 El texto nombra bases y NO se pudo ubicar ni un servidor, ni el Llavero, ni una escritura:
    // eso es «no pude analizarlo», no «no hay nada». Salvo que sea una herramienta de TEXTO (un
    // `grep sqlcmd`, un `cat` de estas notas), se frena (revisores, 2026-09-15).
    // 🔴 Sólo si quedó un pedazo OPACO: un `bash -c "$CMD"` cuyo texto no se puede ver, o un script
    // demasiado grande para leer. «Lo vi entero y no había ningún servidor» —un `az sql server list`,
    // un `command -v sqlcmd`— NO se frena: medido sobre 4.000 comandos reales, esa versión frenaba 4
    // que no tocaban ninguna base, y un freno así se apaga (2026-09-15).
    // 🔴 Ninguna marca de «algo ya se analizó» calla esta red: un tramo inofensivo del MISMO comando (un
    // `sqlcmd -S localhost`) le compraría permiso al tramo opaco de al lado (revisión final, 2026-09-15).
    frenarSiOpaco();
    antesDePasar(cmd);
    process.exit(0);                                    // AC 15: silencio
  }

  if (vencido()) frenar('el freno se quedó sin tiempo para decidir y el comando nombra un servidor de base.', POR_LA_CARGA, { cmd });
  // el reloj se vuelve a mirar después de construir el índice (abajo) y en cada salto de `ps`

  let indice;
  try {
    const mod = require(require('path').join(__dirname, '..', 'production', 'production-index.js'));
    indice = mod.leer({ home: process.env.HOME });
    var clasificar = mod.clasificar;                                              // eslint-disable-line no-var
    if (indice.memoria_alterada) {
      frenar('la memoria de producción fue tocada a mano (su huella no cierra).', [
        'Mientras tanto no se decide nada sobre bases. Si sólo se tocó lo de antes del renombre, resolvelo con `/opt/tycon/bin/tycon-prod-sql --verify`; si no, revisala y bajá lo que corresponda con `--reclassify <host>`.',
      ], { cmd });
    }
  } catch (e) {
    frenar(`no pude leer el índice de servidores (${e.message}).`, [], { cmd });
  }
  if (vencido()) frenar('el freno se quedó sin tiempo mientras leía el índice, y el comando nombra un servidor de base.', POR_LA_CARGA, { cmd });

  // El comando directo de Azure para el firewall sigue frenado; el mensaje dice el único camino: la puerta.
  const esFirewall = /\baz\s+sql\s+server\s+firewall-rule\b/.test(cmd);
  // Una lectura de Azure (`az sql db list`, `show`, `list-usages`…) sobre un servidor de producción también se frena: el
  // catálogo declara servidores y el freno no distingue qué subcomando de `az` sólo lee. El mensaje dice qué usar en su
  // lugar, por la puerta, para que «no puedo mirar» no termine en «andá al portal». Cuenta como lectura sólo si TODA
  // operación `az sql …` del comando (las palabras antes de la primera opción) termina en list, show o list-usages: un
  // `-n list` o un `&& az sql db delete` no la vuelven lectura.
  const opsAzSql = [...cmd.matchAll(/\baz\s+sql((?:\s+[a-z][a-z-]*)+)/g)].map((m) => m[1].trim().split(/\s+/).pop());
  const esLecturaAz = !esFirewall && opsAzSql.length > 0 && opsAzSql.every((v) => ['list', 'show', 'list-usages'].includes(v));
  // Un comando de `az` que no es del firewall: si su operación tiene camino, el MISMO comando por la puerta (`--azure`,
  // sin disfrazarlo); si no, que lo corra la persona en su terminal. El comando se arma sólo si es un único `az …` que la
  // forma canónica acepta: si no, se describe.
  const soloAz = partes.length === 1 && /^az\s/.test(cmd.trim());
  const restoAz = soloAz ? cmd.trim().replace(/^az\s+/, '') : null;
  const palabrasAz = restoAz ? restoAz.match(new RegExp(PALABRA_AZ, 'g')) || [] : [];
  const opAz = restoAz ? operacionAz(palabrasAz) : null;
  const tieneCamino = opAz && (AZURE_CAMBIOS.has(opAz) || AZURE_LECTURAS.has(opAz));
  // el comando listo sólo si el propio freno lo dejaría pasar: con «=@», --debug o --verbose, se describe
  const listoAz = tieneCamino && CANONICA_AZURE.test(`${PUERTA} --azure ${restoAz}`) && !rechazoAzure(palabrasAz, opAz)
    ? `${PUERTA} --azure ${restoAz}` : null;
  const caminoAzure = () => {
    if (esFirewall || !/(?:^|[\s;&|(])az\s/.test(cmd)) return [];
    if (listoAz) {
      return [AZURE_LECTURAS.has(opAz)
        ? 'Esa lectura de Azure va por la puerta, sin cuadro (no cambia nada), y queda anotada:'
        : 'Ese cambio de Azure va por la puerta: la persona lo aprueba en el cuadro, que muestra el comando entero, y queda anotado:',
      `  ${listoAz}`];
    }
    if (tieneCamino) return ['Esa operación de Azure va por la puerta: /opt/tycon/bin/tycon-prod-sql --azure <el comando de az, sin «az»>,',
      'con cada argumento como una palabra simple o entre comillas simples, sin --debug ni --verbose, y sin «@» (ni al',
      'principio ni después de un «=»): los valores van en línea.'];
    return ['Esa operación de Azure no tiene camino aprobado por la puerta: dejale el comando a la persona para que lo corra en su terminal,',
      'y decile qué hace. No la disfraces ni la partas para que pase.'];
  };
  const hostAzure = (h) => (h && h.includes('.') ? h : `${h || '<host>'}.database.windows.net`);
  // `declarado`: la puerta sólo atiende hosts declarados como producción; a uno sin declarar no se le sugieren consultas
  const caminoFirewall = (h, declarado) => (esFirewall
    ? [`Para habilitar la IP de esta máquina en el firewall, el único camino es la puerta: corrélo vos, solo y en primer plano, y el dueño lo aprueba con su click en esta sesión (la regla se cierra sola cuando termina la sesión que la pidió, o a las 8 h): /opt/tycon/bin/tycon-prod-sql --open-firewall ${hostAzure(h)}`,
      `Si el modo automático no te deja correrlo, decíselo a la persona en una línea, con el comando para su terminal: /opt/tycon/bin/tycon-prod-sql --open-firewall ${hostAzure(h)} --session <id>`]
    : esLecturaAz && declarado
      ? ['Las lecturas de Azure sobre un servidor de producción también se frenan. En su lugar, la puerta (con su cuadro):',
        `  el tamaño y el tope: /opt/tycon/bin/tycon-prod-sql ${hostAzure(h)} 'select name, size/128 as mb, max_size/128 as max_mb from sys.database_files'`,
        `  la edición y el nivel: /opt/tycon/bin/tycon-prod-sql ${hostAzure(h)} 'select edition, service_objective from sys.database_service_objectives'`,
        '  (miden la base a la que entra la puerta: la «base» del servidor en su catálogo; si el catálogo no la declara, master)',
        `  si la conexión la rechaza el firewall, lo abrís con la puerta y el dueño lo aprueba con su click: /opt/tycon/bin/tycon-prod-sql --open-firewall ${hostAzure(h)}`]
      : []);
  // un nombre inventado cuenta como localhost: no le compra paso al tramo opaco del mismo comando (abajo)
  let hayDeVerdad = false;
  for (const n of nombrados) {
    if (n.host === null) {
      frenar(`ese comando nombra un servidor de base que no es un literal (${n.crudo}).`, [
        'Un valor que sale de una variable no se puede clasificar: se trata como producción.',
        'Escribí el host tal cual, o declaralo en el .tycon/production.json del repo de ese proyecto.',
      ], { cmd, crudo: n.crudo, causa: 'servidor-no-literal' }, 'produccion');   // el motivo cita el texto del comando
    }
    const c = clasificar(n.host, indice, { valor: n.valor, textos: [cmd, ...ejecutados.map((x) => x.texto)] });
    // un valor detrás de una clave armada que no se sabe si es la del servidor: frena sólo si es de producción (T-1045)
    if (n.soloSiProduccion && c.estado !== 'produccion') { clasificados = true; continue; }
    // 🔴 story 2.6 · ESTO es un `paso` y hay que anotarlo: se miró un servidor y NO era producción.
    //    Anotar sólo los bloqueos hacía que la ficha mostrara este freno bloqueando casi siempre,
    //    cuando en realidad deja pasar casi todo — un numerador sin su denominador (revisor de
    //    fallos silenciosos, 2026-09-16).
    if (c.estado === 'no-produccion') { clasificados = true; if (!c.inventado) hayDeVerdad = true; continue; }
    if (c.estado === 'produccion') {
      frenar(`«${n.host}» está declarado como PRODUCCIÓN${c.repos.length ? ` (en ${c.repos.join(', ')})` : ' (por memoria del propio arnés)'}.`, [
        c.desde === 'memoria'
          ? 'Ese host ya se vio como producción antes; el catálogo de ahora dice otra cosa y no alcanza.'
          : 'Toda consulta a producción pasa por la puerta y la aprobás vos, sentencia por sentencia.',
        ...caminoAzure(),
        `Si de verdad ya no es producción: /opt/tycon/bin/tycon-prod-sql --reclassify ${n.host}`,
        ...caminoFirewall(n.host, true),
      ], { cmd, host: n.host, repos: c.repos, causa: 'base-de-produccion' }, 'produccion');
    }
    // desconocido
    frenar(`«${n.host}» no está declarado en ningún proyecto de esta máquina.`, [
      'Lo que no está declarado se trata como producción.',
      ...caminoAzure(),
      ...caminoFirewall(n.host, false),
      `Si es de un ambiente de prueba, declaralo en <repo>/.tycon/production.json:`,
      `  {"servers":[{"host":"${n.host}","environment":"non-production"}]}`,
      indice.catalogos.length
        ? `  (catálogos que hoy conoce esta máquina: ${indice.catalogos.map((c2) => c2.repo).join(', ')})`
        : '  (esta máquina no tiene NINGÚN catálogo: revisá la raíz de repos con `node scripts/lib/repos-root.js`)',
      ...((indice.errores || []).length
        ? ['', `  ⚠ hay catálogos ILEGIBLES, y sus hosts quedan desconocidos: ${indice.errores.map((e) => `${e.repo} (${e.motivo})`).join(' · ')}`]
        : []),
    ], { cmd, host: n.host }, 'host-no-declarado');
  }
  if (!hayDeVerdad) frenarSiOpaco();
  antesDePasar(cmd);
  if (clasificados) recordDecision({ freno: 'prod-access-guard', regla: 'produccion', veredicto: 'paso', cmd });
  process.exit(0);
}

// ── helpers ───────────────────────────────────────────────────────────────────────────────────
// El shell se come los backslashes de escape: `\security` ejecuta `security` (sin expandir alias).
// Sin des-escapar, el freno miraba un programa llamado «\security» y se salteaba la regla entera
// (pase adversarial 2026-09-15).
const desescapar = (tok) => String(tok).replace(/\\(?=.)/g, '');
// Lo mismo para una palabra que se lee como ruta: en Windows, en una con la letra del disco (`"C:\…\r.py"`), la barra
// invertida separa carpetas, y borrarla rompía la ruta. Sólo para rutas: en un comando escapado cambiaría lo que corre.
const desescaparRuta = (tok) => desescapar(process.platform === 'win32' && /^[A-Za-z]:\\/.test(String(tok))
  ? String(tok).replace(/\\+(?=[\w.~-])/g, '/') : tok);
const basename = (p) => desescapar(p).split('/').pop();
const sinComillas = (s) => String(s).replace(/['"]/g, '');

// Los prefijos cuyas banderas se conocen todas, con las que llevan valor aparte (null: ninguna). `time` es la palabra del
// shell (`-p`) o el programa de GNU o de BSD: `-o <archivo>` y `-f <formato>` llevan valor, también al final de un grupo
// (`-po`) y en su forma larga (`--output`, `--format`); en `-of` o `-pof` la primera toma el resto pegado y no lleva otro.
const BANDERAS_COMPLETAS = {
  time: /^-(?:[A-Za-eg-np-z]*[of]|-output|-format)$/, command: null, nohup: null, builtin: null, noglob: null, nocorrect: null,
};

/** Tokens del segmento sin los prefijos (variables, sudo/env/nice…) ni sus banderas sueltas. */
function tokensDeSegmento(texto, tokens, PREFIJOS) {
  const comido = (String(texto).match(PREFIJOS) || [''])[0];
  const t = tokens(texto.replace(PREFIJOS, ''));
  // `nice -n 5 security …` y `sudo -u deva security …`: PREFIJOS come la palabra pero no su bandera
  // con argumento, y el programa quedaba escondido detrás (pase adversarial 2026-09-15). Una bandera de una letra seguida
  // de una palabra se toma como bandera con su valor.
  // La excepción es un prefijo cuyas banderas se conocen todas (BANDERAS_COMPLETAS): ahí decide su tabla, y `time -p
  // sqlcmd` ya no esconde el cliente como si fuera el valor de `-p` (T-1105). Si lo que sigue a la bandera es otro prefijo
  // (`time -p nice -5 sqlcmd`), se lee como siempre: la regla de siempre ya lo cubría.
  const esPrefijo = (w) => Object.prototype.hasOwnProperty.call(PREFIJOS_DE_PROGRAMA, w);
  const tablaDe = (p) => (p && Object.prototype.hasOwnProperty.call(BANDERAS_COMPLETAS, p) ? BANDERAS_COMPLETAS[p] : undefined);
  let ultimo = tokens(comido).filter(esPrefijo).pop();
  let completa = tablaDe(ultimo);
  let i = 0;
  let porTabla = false;
  while (i < t.length && /^-/.test(t[i])) {
    // `command -v sqlcmd` sólo pregunta si está instalado: no corre nada
    if (ultimo === 'command' && /^-[a-zA-Z]*[vV]/.test(t[i])) return [];
    const siguiente = t[i + 1];
    const deLaTabla = completa !== undefined && !(siguiente !== undefined && esPrefijo(basename(siguiente)));
    const conValor = deLaTabla ? !!(completa && completa.test(t[i])) && siguiente !== undefined
      : /^-[a-zA-Z]$/.test(t[i]) && siguiente !== undefined && !/^-/.test(siguiente);
    porTabla = porTabla || deLaTabla;
    // la regla de siempre se comió otro prefijo como valor: sus banderas se leen como las de él (`time -p command -v
    // sqlcmd` con la tabla de command; `time -p sudo -u deva sqlcmd` con la regla de siempre, como en main)
    if (!deLaTabla && conValor) { ultimo = basename(siguiente); completa = tablaDe(ultimo); }
    i += conValor ? 2 : 1;
  }
  // con la tabla, una asignación detrás de las banderas (`time -p X=1 sqlcmd`) no es el programa
  if (porTabla) while (i < t.length && ASIGNACION.test(t[i])) i++;
  return t.slice(i);
}

/** ¿Todos los segmentos son herramientas de TEXTO? (un `grep sqlcmd`, un `cat` de notas: no tocan bases) */
function soloLeeTexto(partes, tokens, PREFIJOS) {
  const SOLO_TEXTO = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'cat', 'bat', 'less', 'more', 'head', 'tail', 'echo', 'printf', 'man', 'wc', 'sort', 'uniq', 'cut', 'tr', 'jq', 'yq', 'diff', 'ls', 'find', 'stat', 'file', 'which', 'type', 'whence', 'git', 'sed', 'awk', 'column', 'open', 'code', 'tee']);
  const segs = partes.filter(({ texto }) => texto.trim());
  if (!segs.length) return false;
  return segs.every(({ texto }) => {
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    if (!t.length) return true;
    const prog = basename(t[0]);
    if ((prog === 'sed' || prog === 'awk') && t.some((x) => /^-i/.test(x))) return false;   // escriben
    // awk que corre comandos (`system(…)`, `getline` de un comando, la salida por tubería) no es sólo texto
    if (/^[gmn]?awk$/.test(prog) && t.some((x) => /system\s*\(|getline|\|\s*\x22/.test(String(x)))) return false;
    return SOLO_TEXTO.has(prog);
  });
}

// Intérpretes que reciben el programa en un argumento, y la bandera con la que lo reciben.
const INTERPRETES = { bash: ['-c'], sh: ['-c'], zsh: ['-c'], ksh: ['-c'], dash: ['-c'], python: ['-c'], python3: ['-c'], node: ['-e', '--eval', '-p', '--print'], perl: ['-e', '-E'], ruby: ['-e'], php: ['-r'], pwsh: ['-Command', '-c'], powershell: ['-Command', '-c'], osascript: ['-e'], security: ['-i'],
  rscript: ['-e'], lua: ['-e'], luajit: ['-e'], julia: ['-e', '-E', '--eval', '--print'], bun: ['-e', '--eval', '-p', '--print'],
  raku: ['-e'], elixir: ['-e', '--eval'], r: ['-e'] };
Object.setPrototypeOf(INTERPRETES, null);
// Los intérpretes cuyo código no corre un cliente escrito suelto: su nombre es texto del programa (una cadena, una lista).
// Perl, Ruby y PHP no: una comilla invertida (`` `sqlcmd …` ``) corre la consola
const CODIGO_SIN_CONSOLA = /^(?:python[\d.]*|node|nodejs)$/;
const CORRE_ARCHIVO = new Set(['bash', 'sh', 'zsh', 'ksh', 'dash', 'python', 'python3', 'node', 'perl', 'ruby', 'php', 'osascript', 'source', '.', 'pwsh', 'powershell',
  'rscript', 'lua', 'luajit', 'julia', 'raku', 'elixir']);
const MAX_ESCONDIDO = 64 * 1024;
const MAX_ANIDADOS = 32;                    // textos escondidos que se abren buscando otros adentro
const MAX_CARPETAS_VISTAS = 8;              // carpetas en que se buscan los guiones de un texto escondido; más, opaco
// Los shells que corren el texto de `-c`, también con otras letras juntas (`-lc`, `-ce`, `-lic`)
const SHELLS_CON_C = new Set(['sh', 'bash', 'zsh', 'ksh', 'dash', 'ash', 'mksh', 'yash', 'fish', 'tcsh', 'csh']);
/**
 * El texto que corre el shell de `t[i]` con `-c` (sola o junta con otras letras: `-lc`, `-ce`), salteando las opciones
 * que van antes, con su valor aparte (`-o pipefail`, `--rcfile x`). Null si no lleva `-c`: la primera palabra que no es
 * una opción es un guion.
 */
function comandoDeShell(t, i) {
  let conC = false;
  let j = i + 1;
  for (; j < t.length; j++) {
    const w = String(t[j]);
    if (w === '--' || w === '-') { j++; break; }
    if (w === '--command') return t[j + 1] === undefined ? null : String(t[j + 1]);
    if (/^--command=/.test(w)) return w.slice('--command='.length);
    if (/^[-+][oO]$/.test(w) || /^--(?:rcfile|init-file|init-command)$/.test(w)
      || (w === '-C' && nombreDePrograma(t[i]) === 'fish')) { j++; continue; }
    if (/^--/.test(w)) continue;
    if (/^[-+][A-Za-z]+$/.test(w)) {
      if (w[0] === '-' && w.includes('c')) conC = true;
      if (/[oO]/.test(w.slice(1))) j++;                     // `-co pipefail`: la `o` lleva su valor aparte
      continue;
    }
    break;
  }
  // con `-c`, el texto es la primera palabra que no es una opción (`bash -c -e '…'`, `bash -c -- '…'`)
  return conC && t[j] !== undefined ? String(t[j]) : null;
}
// ¿Este tramo corre como comandos lo que le llega por la entrada? Un shell sin `-c` ni guion (`bash`, `sh -s -- a`,
// `bash /dev/stdin`), `su` sin `-c`, ssh sin comando o con un shell así del otro lado, o un shell al final de otro
// programa (`docker exec -i c bash`, `kubectl exec -i p -- sh`, `sudo bash`)
function shellQueLeeLaEntrada(t, i) {
  const args = [];
  for (let k = trasLasRedirecciones(t, i + 1); k < t.length; k = trasLasRedirecciones(t, k + 1)) args.push(String(t[k]));
  if (comandoDeShell(t, i) !== null) return false;
  const sinValor = [];
  for (let k = 0; k < args.length; k++) {
    if (/^-[A-Za-z]+$/.test(args[k]) && args[k].includes('s')) return true;   // `-s`: lee de la entrada
    if (/^[-+][A-Za-z]+$/.test(args[k]) && /[oO]/.test(args[k])) { k++; continue; }   // `-o x`, `-euo pipefail`
    if (/^--(?:rcfile|init-file)$/.test(args[k])) { k++; continue; }
    sinValor.push(args[k]);
  }
  return sinValor.every((w) => /^[-+]/.test(w) || ARCHIVOS_DE_LA_ENTRADA.has(w));
}
const ARCHIVOS_DE_LA_ENTRADA = new Set(['/dev/stdin', '/dev/fd/0', '/proc/self/fd/0', '-']);
function leeComandosPorLaEntrada(t) {
  const prog = nombreDePrograma(t[0]);
  if ((prog === 'source' || prog === '.') && ARCHIVOS_DE_LA_ENTRADA.has(String(t[1]))) return true;
  if (SHELLS_CON_C.has(prog)) return shellQueLeeLaEntrada(t, 0);
  if (prog === 'su' || prog === 'runuser') return valorDeOpcion(t, 1, 'c', ['--command', '--session-command']) === null;
  if (prog === 'ssh' || prog === 'autossh' || prog === 'slogin' || prog === 'rsh') {
    const pasados = comandosQuePasaAOtroPrograma(t);
    return !pasados.length || textoLeeLaEntrada(pasados[0]);
  }
  // PowerShell sin comando (`pwsh`, `pwsh -NoProfile`) o con `-Command -`
  if (prog === 'pwsh' || prog === 'powershell') {
    const args = [];
    for (let k = trasLasRedirecciones(t, 1); k < t.length; k = trasLasRedirecciones(t, k + 1)) args.push(String(t[k]));
    const iC = args.findIndex((w) => /^-(?:c|command|f|file)$/i.test(w));
    if (iC < 0) return !args.some((w) => !w.startsWith('-'));
    return args[iC + 1] === '-';
  }
  // un shell que es el último programa detrás de uno que corre otro (`docker exec -i c bash`, `sudo -E bash`)
  if (CORREN_OTRO_PROGRAMA.has(prog)) {
    for (let k = t.length - 1; k > 0; k--) {
      if (!SHELLS_CON_C.has(nombreDePrograma(t[k]))) continue;
      return shellQueLeeLaEntrada(t, k);
    }
  }
  return false;
}
// ¿El texto de un comando (el de ssh del otro lado, por ejemplo) corre lo que le llega por la entrada? Con `sudo -s`,
// `sudo -u root bash`, `env bash`, `exec bash` delante también
function textoLeeLaEntrada(texto, prof = 0) {
  if (prof > 4) return true;
  const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const crudo = sp.tokens(String(texto));
  const delPrefijo = comandoDePrefijo(String(texto));
  if (nombreDePrograma(crudo[0] || '') === 'sudo' && crudo.slice(1).some(esOpcionDeShellDeSudo) && !delPrefijo.length) return true;
  if (delPrefijo.length) return textoLeeLaEntrada(delPrefijo[0], prof + 1);
  const t = tokensDeSegmento(String(texto), sp.tokens, sp.PREFIJOS);
  return t.length > 0 && leeComandosPorLaEntrada(t);
}
// Programas que corren otro programa que se les nombra (y le pasan su entrada)
const CORREN_OTRO_PROGRAMA = new Set(['docker', 'podman', 'nerdctl', 'kubectl', 'oc', 'lxc', 'incus', 'sudo', 'doas', 'ionice',
  'nsenter', 'chroot', 'unshare', 'firejail', 'flatpak-spawn', 'distrobox', 'toolbox', 'wsl', 'env', 'nice', 'nohup',
  'setsid', 'stdbuf', 'timeout', 'time']);
// ¿Este tramo es un intérprete que lee su programa de la entrada (`python3`, `python3 -`, `perl`, `node -`)?
const INTERPRETES_DE_LA_ENTRADA = new Set(['python', 'python3', 'perl', 'ruby', 'node', 'php', 'lua', 'luajit', 'julia', 'raku', 'rscript',
  'r', 'elixir', 'bun']);
function interpreteQueLeeLaEntrada(t) {
  const prog = nombreDePrograma(t[0]);
  // `deno run -`, `bun run -` (con opciones delante, también con su valor aparte: `--ext ts`)
  if (prog === 'deno' || prog === 'bun') {
    const k = t.findIndex((w) => String(w) === 'run');
    if (k > 0) {
      for (let n = k + 1; n < t.length; n++) {
        const w = String(t[n]);
        if (w === '-') return true;
        if (!w.startsWith('-')) return false;
        if (DENO_CON_VALOR.has(w)) n++;
      }
      return false;
    }
    if (prog === 'deno') return false;
  }
  if (!INTERPRETES_DE_LA_ENTRADA.has(prog)) return false;
  for (let k = trasLasRedirecciones(t, 1); k < t.length; k = trasLasRedirecciones(t, k + 1)) {
    const w = String(t[k]);
    if (w === '-') return true;
    if (!w.startsWith('-')) return false;                     // un guion o un módulo: no lee la entrada
    if (/^-[cemErp]$|^--(?:eval|print)$/.test(w)) return false;
  }
  return true;
}

// El comando que corre `sudo` (con `-s`/`-i` lo pasa al shell con -c) o `env` (con `-S` parte su texto en palabras).
// PREFIJOS se come `sudo` y `env`, y una opción suya sin valor (`sudo -E`, `env -i`) se llevaba el comando como si
// fuera su valor. Se lee con las palabras crudas, con sus comillas, y detrás de `nice`, `time`, `nohup`, `command`,
// `exec`, `timeout` y de otro `sudo` o `env`
const SUDO_CON_VALOR = new Set(['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U', '-T', '-R']);
// `sudo -s`, `sudo -i` (también junto a otras letras: `-Es`) y sus nombres largos: corren un shell
const esOpcionDeShellDeSudo = (w) => (/^-[A-Za-z]+$/.test(String(w)) && /[si]/.test(String(w))) || w === '--shell' || w === '--login';
const SUDO_LARGAS_CON_VALOR = new Set(['--user', '--group', '--host', '--prompt', '--close-from', '--chdir', '--role',
  '--type', '--other-user', '--command-timeout']);
const ENV_CON_VALOR = new Set(['-u', '--unset', '-C', '--chdir', '-a']);
function comandoDePrefijo(texto) {
  const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  // las palabras, sin las redirecciones ni sus destinos (`sudo -E bash <<< '…'`: el texto del `<<<` no es un argumento)
  let crudas = [];
  try {
    let destino = false;
    for (const x of sp.lexWords(String(texto))) {
      if (x.type === 'redir') { destino = true; continue; }
      if (destino) { destino = false; continue; }
      crudas.push(x.raw);
    }
  } catch { return []; }
  const leida = (k) => String(sp.tokens(crudas[k] || '')[0] || '');
  let i = 0;
  for (let vueltas = 0; vueltas < 8 && i < crudas.length; vueltas++) {
    while (i < crudas.length && ASIGNACION.test(leida(i))) i++;
    const prog = nombreDePrograma(leida(i));
    if (prog === 'nice' || prog === 'time' || prog === 'nohup' || prog === 'command' || prog === 'exec' || prog === 'timeout') {
      i++;
      while (i < crudas.length && leida(i).startsWith('-')) i += /^-[nks]$/.test(leida(i)) ? 2 : 1;
      if (prog === 'timeout') i++;                          // la duración
      continue;
    }
    if (prog === 'sudo') {
      let j = i + 1;
      for (; j < crudas.length; j++) {
        const w = leida(j);
        if (w === '--') { j++; break; }
        if (ASIGNACION.test(w)) continue;
        if (!w.startsWith('-')) break;
        if (SUDO_CON_VALOR.has(w) || SUDO_LARGAS_CON_VALOR.has(w)) { j++; continue; }
        // `-iu root`: el grupo termina en una letra con valor
        if (/^-[A-Za-z]+$/.test(w) && SUDO_CON_VALOR.has(`-${w[w.length - 1]}`)) j++;
      }
      while (j < crudas.length && ASIGNACION.test(leida(j))) j++;
      const resto = crudas.slice(j);
      if (!resto.length) return [];
      const siguiente = nombreDePrograma(leida(j));
      if (siguiente === 'sudo' || siguiente === 'env') { i = j; continue; }
      return [resto.join(' ')];
    }
    if (prog === 'env') {
      let j = i + 1;
      for (; j < crudas.length; j++) {
        const w = leida(j);
        if (w === '--split-string' || (/^-[a-zA-Z0-9]+$/.test(w) && w.endsWith('S'))) return crudas[j + 1] === undefined ? [] : [[leida(j + 1), ...crudas.slice(j + 2)].join(' ')];
        // pegado: `--split-string=…`, o `-S…` con otras letras delante (`-iS'…'`)
        const kS = w.indexOf('S');
        const pegado = w.startsWith('--split-string=') ? w.slice('--split-string='.length)
          : (!w.startsWith('--') && kS > 0 && kS < w.length - 1 && /^-[a-zA-Z0-9]*$/.test(w.slice(0, kS)) ? w.slice(kS + 1) : null);
        if (pegado) return [[pegado, ...crudas.slice(j + 1)].join(' ')];
        if (ENV_CON_VALOR.has(w)) { j++; continue; }
        if (w === '--') { j++; break; }
        if (!w.startsWith('-') && !ASIGNACION.test(w)) break;
      }
      const resto = crudas.slice(j);
      if (!resto.length) return [];
      const siguiente = nombreDePrograma(leida(j));
      if (siguiente === 'sudo' || siguiente === 'env') { i = j; continue; }
      return [resto.join(' ')];
    }
    return [];
  }
  return [];
}

// Lo que el código de un intérprete le pasa al shell: `system("…")`, `os.system(f'…')`, `subprocess.run(args="…")`,
// `subprocess.run(['sqlcmd', '-S', …])` (la lista, unida con blancos), `execSync('…')`, `execFileSync('sqlcmd', [ … ])`,
// `popen`, `shell_exec`, `passthru`, `os.execute`, `os.posix_spawn`, `execa` de node, `qx(…)`, `do shell script "…"` de osascript y `do script` /
// `write text` de las terminales. Los nombres que se usan para otras cosas (`run`, `call`, `exec`, `spawn`) cuentan
// sólo con su paréntesis. Se lee con un recorrido, sin expresiones que puedan volver atrás
const LLAMADAS_AL_SHELL = ['system', 'popen', 'execSync', 'execFileSync', 'execFile', 'exec', 'spawnSync', 'spawn',
  'check_output', 'check_call', 'getoutput', 'getstatusoutput', 'run', 'call', 'Popen', 'shell_exec', 'passthru',
  'proc_open', 'pcntl_exec', 'execute', 'execv', 'execvp', 'execve', 'execvpe', 'execl', 'execlp', 'execle', 'execlpe',
  'spawnl', 'spawnlp', 'spawnv', 'spawnvp', 'split', 'create_subprocess_exec', 'create_subprocess_shell', 'capture2',
  'capture2e', 'capture3', 'popen2', 'popen3', 'qx', '%x', 'do shell script', 'do script', 'write text', 'system2',
  'shell', 'Command', 'pipe', 'cmd', 'Cmd', 'posix_spawn', 'posix_spawnp', 'execa', 'execaSync', 'execaCommand',
  'execaCommandSync', 'execaNode'];
// los nombres que se usan para otras cosas cuentan con su paréntesis o con un texto pegado (`os.execute"…"` de lua,
// `shell "…"` de raku)
const CON_PARENTESIS = new Set(['run', 'call', 'spawn', 'execute', 'split', 'shell', 'Command', 'pipe', 'cmd', 'Cmd']);
const MAX_TEXTOS_DEL_CODIGO = 32;
// Los pasos que le quedan a la lectura del código en curso. Un código armado para que cada llamada lo recorra entero otra
// vez (listas y objetos anidados sin cerrar) se corta: lo que no se leyó queda como algo que no se ve (opaco)
const MAX_PASOS_DEL_CODIGO = 4000000;
let pasosDelCodigo = Infinity;
const sinPasos = () => pasosDelCodigo < 0;
function conPasos(fn) {
  const afuera = pasosDelCodigo === Infinity;
  if (afuera) pasosDelCodigo = MAX_PASOS_DEL_CODIGO;
  try {
    const v = fn();
    if (sinPasos() || vencido()) v.incompleto = true;
    return v;
  } finally { if (afuera) pasosDelCodigo = Infinity; }
}
// Un texto entre comillas desde `i` (con prefijo f/r/b/u y comillas triples), o null: { texto, fin }. Con `decodificar`,
// los escapes de un carácter por su número (`'\x2dS'`, `'\u002dS'`, `'\055S'`) quedan como el carácter: así los recibe el
// programa. Se decodifican en el mismo recorrido, para que `'\\x2d'` (la barra escapada) no se lea como un guion (T-1888)
function textoDelCodigo(c, i, decodificar = false) {
  let k = i;
  while (k < c.length && /[frbuFRBU]/.test(c[k]) && k - i < 2) k++;
  const cruda = /[rR]/.test(c.slice(i, k));
  const comilla = c[k];
  if (sinPasos()) return null;
  // el texto largo de lua (`[[…]]`)
  if (comilla === '[' && c[k + 1] === '[' && k === i) {
    const fin = c.indexOf(']]', k + 2);
    pasosDelCodigo -= fin < 0 ? c.length - k : fin - k;
    return fin < 0 ? null : { texto: c.slice(k + 2, fin), fin: fin + 2 };
  }
  if (comilla !== '"' && comilla !== "'" && comilla !== '`') return null;
  const triple = c.startsWith(comilla.repeat(3), k);
  const cierre = triple ? comilla.repeat(3) : comilla;
  let v = '';
  let j = k + cierre.length;
  for (; j < c.length && !c.startsWith(cierre, j); j++) {
    // en una cadena cruda (`r"C:\Tools\sqlcmd"`) la barra queda; si no, `\\` es una y `\"` la comilla
    if (c[j] === '\\' && j + 1 < c.length) {
      const num = decodificar && !cruda ? /^(?:x([0-9A-Fa-f]{2})|u([0-9A-Fa-f]{4})|([0-7]{1,3}))/.exec(c.slice(j + 1, j + 6)) : null;
      if (num) {
        v += String.fromCharCode(parseInt(num[1] || num[2] || num[3], num[3] ? 8 : 16));
        j += num[0].length; continue;
      }
      if (cruda || !/[\\\x27\x22\x60]/.test(c[j + 1])) v += '\\';
      v += c[j + 1]; j++; continue;
    }
    v += c[j];
  }
  pasosDelCodigo -= j - k;
  return j < c.length ? { texto: v, fin: j + cierre.length } : null;
}
// Una lista o una tupla de textos desde `i` (`['sqlcmd', '-S', 'x']`, `('sqlcmd', …)`), unida con blancos, o null
function listaDelCodigo(c, i) {
  if ((c[i] !== '[' && c[i] !== '(') || sinPasos()) return null;
  if (c[i] === '[' && c[i + 1] === '[') return null;                     // el texto largo de lua
  const cierre = c[i] === '[' ? ']' : ')';
  const partes = [];
  let k = i + 1;
  while (k < c.length && partes.length < 256) {
    while (k < c.length && /[\s,]/.test(c[k])) k++;
    // un comentario entre los elementos (`# it's …`) se salta hasta el fin del renglón: su apóstrofo abría un
    // texto que no existe y la lista se leía mal (T-1888)
    if (esComentarioEnLista(c, k)) { k = finDeRenglon(c, k); continue; }
    if (c[k] === cierre) {
      // la lista sumada a otra (`['sqlcmd'] + ['-S', x]`): el programa recibe las dos (T-1888)
      let m = k + 1;
      while (m < c.length && /[ \t]/.test(c[m])) m++;
      if (c[m] === '+') {
        m++;
        while (m < c.length && /\s/.test(c[m])) m++;
        const otra = c[m] === '[' || c[m] === '(' ? listaDelCodigo(c, m) : null;
        if (otra) return { texto: [...partes, otra.texto].filter(Boolean).join(' '), fin: otra.fin };
      }
      return { texto: partes.join(' '), fin: k + 1 };
    }
    // la lista desempaquetada adentro de otra (`*['-S', x]` de python, `...['-S', x]` de javascript): sus elementos van
    // sueltos, como los recibe el programa (T-1888)
    const desempaca = c[k] === '*' && c[k + 1] !== '*' ? 1 : c.startsWith('...', k) ? 3 : 0;
    if (desempaca && (c[k + desempaca] === '[' || c[k + desempaca] === '(')) {
      const adentro = listaDelCodigo(c, k + desempaca);
      if (adentro) { if (adentro.texto) partes.push(adentro.texto); k = adentro.fin; continue; }
    }
    const e = elementoDeLista(c, k, cierre);
    if (!e) return null;
    partes.push(citarElemento(e.texto));
    k = e.fin;
  }
  return null;
}
// Un elemento de una lista, citado como una sola palabra del shell: el programa lo recibe entero, y un `;`, un `#`, un
// salto de renglón o un blanco adentro (`'\x3b'`, `'a b'`) no parten el comando. Lo que no se sabe (`${DESCONOCIDO}`)
// queda como una variable entre comillas dobles, que se sigue leyendo como algo que no se sabe (T-1888)
function citarElemento(e) {
  const s = String(e);
  if (/^[\w@%+=:,./-]+$/.test(s)) return s;
  return `"${s.replace(/[\\"`]/g, '\\$&').replace(/\$(?!\{DESCONOCIDO\}|DESCONOCIDO(?!\w))/g, '\\$')}"`;
}
// Un comentario de renglón en `k` adentro de una lista: `# …` (python, ruby, perl). El `//` no: en python, perl, ruby y
// lua es un operador (`a // b`), y leído como comentario se comía el resto del renglón
function esComentarioEnLista(c, k) {
  return c[k] === '#' && /\s/.test(c[k + 1] === undefined ? '\n' : c[k + 1]);
}
function finDeRenglon(c, k) {
  const n = c.indexOf('\n', k);
  pasosDelCodigo -= (n < 0 ? c.length : n) - k;
  return n < 0 ? c.length : n + 1;
}
// Las marcas `{…}` de un texto con formato: la que trae un texto escrito (`{"S"}` de una f-string) vale ese texto, las
// demás lo que no se sabe; `{{` y `}}` son la llave misma
function marcasDeFormato(texto, literales) {
  return String(texto).replace(/\{\{|\}\}|\{([^{}]*)\}/g, (todo, adentro) => {
    if (todo === '{{') return '{';
    if (todo === '}}') return '}';
    const lit = literales ? /^\s*(?:"([^"\\]*)"|'([^'\\]*)')\s*$/.exec(adentro) : null;
    return lit ? (lit[1] !== undefined ? lit[1] : lit[2]) : '${DESCONOCIDO}';
  });
}
// Un elemento de una lista desde `k`, hasta la próxima coma o el cierre al mismo nivel, o null: { texto, fin }. El
// elemento armado por partes es UNA palabra, como la recibe el programa: `'-'+'S'`, `"-" "S"` (dos textos seguidos de
// python) y `'-' .. 'S'` dan `-S`. Lo que no es un texto ni un número (una variable, una llamada) queda como
// `${DESCONOCIDO}` pegado a lo demás: `'-' + f` da `-${DESCONOCIDO}`, que puede ser la bandera del servidor. Leído como
// dos palabras, la bandera quedaba partida y el freno juzgaba el servidor anterior (T-1845)
function elementoDeLista(c, k, cierre) {
  const pedazos = [];
  const desde = k;
  let trasSuma = false;
  while (k < c.length && c[k] !== ',' && c[k] !== cierre) {
    if (sinPasos()) return null;
    if (/\s/.test(c[k])) { k++; continue; }
    if (esComentarioEnLista(c, k)) { k = finDeRenglon(c, k); continue; }
    // los escapes por número (`'\x2dS'`) como el carácter; una f-string (`f'-{"S"}'`) con sus marcas leídas (T-1888)
    const t = textoDelCodigo(c, k, true);
    if (t) {
      const conFormato = /[fF]/.test(c.slice(k, k + 3).replace(/['"`].*$/, ''));
      pedazos.push(conFormato ? marcasDeFormato(t.texto, true) : t.texto);
      k = t.fin; trasSuma = false; continue;
    }
    // el formato de `str.format` (`'-{}'.format(x)`): cada marca vale lo que no se sabe, y la llamada se salta (T-1888)
    if (typeof pedazos[pedazos.length - 1] === 'string' && c.startsWith('.format(', k)) {
      pedazos[pedazos.length - 1] = marcasDeFormato(pedazos[pedazos.length - 1], false);
      if (pedazos.length === 1 && pedazos[0].startsWith('${DESCONOCIDO}')) pedazos[0] = null;
      k += '.format'.length;
      let nivel = 0;
      for (; k < c.length; k++) {
        const t2 = nivel > 0 ? textoDelCodigo(c, k) : null;
        if (t2) { k = t2.fin - 1; continue; }
        if (c[k] === '(') nivel++;
        else if (c[k] === ')') { nivel -= 1; if (nivel === 0) { k++; break; } }
      }
      continue;
    }
    // un paréntesis al empezar o detrás de una suma agrupa (`('-' + 'S')`): vale lo de adentro. Detrás de un nombre es una
    // llamada, y sigue siendo algo que no se sabe (T-1888)
    if (c[k] === '(' && (!pedazos.length || trasSuma)) {
      const g = elementoDeLista(c, k + 1, ')');
      if (g && c[g.fin] === ')') {
        pedazos.push(g.texto === '$DESCONOCIDO' ? null : g.texto);
        k = g.fin + 1; trasSuma = false; continue;
      }
    }
    // el formato de python (`'-%s' % x`, `'h,%d' % port`): cada marca del texto vale lo que no se sabe, y lo de la derecha
    // del `%` (un texto, un nombre, una tupla) se salta
    if (typeof pedazos[pedazos.length - 1] === 'string' && c[k] === '%' && c[k + 1] !== '=') {
      pedazos[pedazos.length - 1] = pedazos[pedazos.length - 1].replace(/%[-# +]*\d*(?:\.\d+)?[sdifrxXeEgGc]/g, '${DESCONOCIDO}');
      // el formato que empieza con una marca (`'%s-Schema.sql' % base`) empieza opaco: entero, como `base + '…'`
      if (pedazos.length === 1 && pedazos[0].startsWith('${DESCONOCIDO}')) pedazos[0] = null;
      k++;
      while (k < c.length && /\s/.test(c[k])) k++;
      const t3 = textoDelCodigo(c, k);
      if (t3) { k = t3.fin; continue; }
      if (c[k] === '(') {
        let nivel = 0;
        for (; k < c.length; k++) {
          if (c[k] === '(') nivel++;
          else if (c[k] === ')') { nivel -= 1; if (nivel === 0) { k++; break; } }
        }
        continue;
      }
      while (k < c.length && /[\w$@.]/.test(c[k])) k++;
      continue;
    }
    // la suma de textos: `+` (python, node), `..` (lua), `.` (perl, php); un `.nombre` pegado es un método
    if (pedazos.length && (c[k] === '+' || (c[k] === '.' && !/\w/.test(c[k + 1] || '')))) {
      k += c.startsWith('..', k) ? 2 : 1;
      trasSuma = true;
      continue;
    }
    trasSuma = false;
    const numero = /^\d+(?![\w.])/.exec(c.slice(k, k + 24));
    if (numero && !pedazos.length) { pedazos.push(numero[0]); k += numero[0].length; continue; }
    // otra cosa: un nombre, una llamada con sus paréntesis, un índice; los textos de adentro se saltan enteros
    if (')]}'.includes(c[k])) return null;
    if ('([{'.includes(c[k])) {
      let nivel = 0;
      while (k < c.length) {
        const t2 = nivel > 0 ? textoDelCodigo(c, k) : null;
        if (t2) { k = t2.fin; continue; }
        if ('([{'.includes(c[k])) nivel++;
        else if (')]}'.includes(c[k])) { nivel -= 1; if (nivel === 0) { k++; break; } }
        k++;
      }
    } else if (/[\w$@]/.test(c[k])) {
      while (k < c.length && /[\w$@.]/.test(c[k])) k++;
    } else k++;
    const antes = pedazos[pedazos.length - 1];
    // el puerto que sale de una variable (`'localhost,' + str(port)`): el servidor es lo de antes de la coma
    if (antes !== null && !(typeof antes === 'string' && antes.endsWith(','))) pedazos.push(null);
  }
  pasosDelCodigo -= k - desde;
  if (k >= c.length || !pedazos.length) return null;
  // lo que empieza opaco (`base + '-Schema.sql'`, `f + 'S'`) se lee entero como algo que no se sabe, como siempre
  if (pedazos[0] === null) return { texto: '$DESCONOCIDO', fin: k };
  // el puerto que no se sabe detrás de la coma no cambia el servidor
  const unido = pedazos.map((p) => (p === null ? '${DESCONOCIDO}' : p)).join('').replace(/,(?:\$\{DESCONOCIDO\})+$/, ',');
  return { texto: unido, fin: k };
}
// Una lista de R (`c('-S', 'x')`), un texto o una lista desde `i`, o null: { texto, fin }
function valorDelCodigo(c, i) {
  if (c[i] === 'c' && c[i + 1] === '(') return listaDelCodigo(c, i + 1);
  return listaDelCodigo(c, i) || textoDelCodigo(c, i) || objetoDelCodigo(c, i);
}
// Los valores que el código le asigna a una variable (`cmd = '…'`, `const args = [ … ]`, `my $cmd = "…"`,
// `cmd <- "…"`, `c := "…"`, `const c: string = '…'`): el primer texto o la primera lista de cada asignación. Una suma de
// textos deja sólo el primero, y entonces el comando queda sin el valor que se le suma. Una variable que el código cambia
// después (`args.push(…)`, `cmd += …`, `cmd[0] = …`) o que alguna vez recibe algo que no es un texto ni una lista no se
// resuelve: el comando queda como si no se viera. Con más apariciones del nombre que las que se miran, `incompleto`
const MAX_ASIGNACIONES = 8;
const MAX_APARICIONES = 256;
// los métodos que cambian una lista o un texto en su lugar
const CAMBIAN_LA_VARIABLE = new Set(['append', 'push', 'extend', 'insert', 'unshift', 'splice', 'add', 'update',
  'concat', 'replace', 'sub', 'gsub', 'chomp', 'strip', 'prepend']);
function valoresDeVariableDelCodigo(c, nombre) {
  const out = [];
  out.incompleto = false;
  let vistas = 0;
  for (let k = c.indexOf(nombre); k >= 0; k = c.indexOf(nombre, k + 1)) {
    if (++vistas > MAX_APARICIONES || sinPasos()) { out.incompleto = true; return out; }
    pasosDelCodigo -= 32;
    if (/[\w$@.]/.test(c[k - 1] || '') || /\w/.test(c[k + nombre.length] || '')) continue;
    let i = k + nombre.length;
    while (i < c.length && /[ \t]/.test(c[i])) i++;
    // un cambio en su lugar: `cmd.push(…)`, `cmd[0] = …`, `cmd += …`, `$cmd .= …`, `cmd << …`, `cmd++`
    if (c[i] === '.') {
      let m = i + 1;
      while (m < c.length && /\w/.test(c[m]) && m - i < 32) m++;
      if (CAMBIAN_LA_VARIABLE.has(c.slice(i + 1, m)) || c[i + 1] === '=') return [];
    }
    if (c[i] === '[') {
      const cierra = c.indexOf(']', i);
      let m = cierra < 0 ? c.length : cierra + 1;
      while (m < c.length && /[ \t]/.test(c[m])) m++;
      if (c[m] === '=' && c[m + 1] !== '=') return [];
    }
    if (((c[i] === '+' || c[i] === '-' || c[i] === '<') && c[i + 1] === c[i]) || ('+-*|&'.includes(c[i]) && c[i + 1] === '=')) return [];
    // el tipo de typescript delante del `=`: `c: string = …`
    if (c[i] === ':' && c[i + 1] !== '=') {
      let m = i + 1;
      while (m < c.length && m - i < 40 && /[\w\s<>[\]|.]/.test(c[m])) m++;
      if (c[m] === '=') i = m;
    }
    if (c[i] === '=' && c[i + 1] !== '=' && c[i + 1] !== '>' && c[i - 1] !== '!') i += 1;
    else if ((c[i] === '<' && c[i + 1] === '-') || (c[i] === ':' && c[i + 1] === '=')) i += 2;
    else continue;
    while (i < c.length && /[ \t]/.test(c[i])) i++;
    const v = valorDelCodigo(c, i);
    if (!v || !v.texto.trim()) return [];
    if (out.length >= MAX_ASIGNACIONES) return [];
    out.push(v.texto);
  }
  return out;
}
// El nombre de variable que empieza en `i` (`cmd`, `$cmd`, `@args`, también usado en una expresión: `cmd.split()`,
// `cmd + ''`), o null. Un texto que es sólo la variable (`"$c"`, `"${c}"` de perl) también la nombra
function variableDelCodigo(c, i) {
  const t = textoDelCodigo(c, i);
  if (t) {
    const v = /^\$\{?([A-Za-z_]\w{0,63})\}?$/.exec(t.texto);
    return v ? `$${v[1]}` : null;
  }
  let j = i;
  if (c[j] === '$' || c[j] === '@') j++;
  if (!/[A-Za-z_]/.test(c[j] || '')) return null;
  while (j < c.length && /\w/.test(c[j]) && j - i < 64) j++;
  let k = j;
  while (k < c.length && /\s/.test(c[k])) k++;
  // una llamada (`build(…)`) no es la variable
  return c[k] === '(' ? null : c.slice(i, j);
}
// Lo que lleva un objeto de opciones (`{ cmd: [ … ] }`, `{ args: [ … ] }`, `{"command": "…"}`) desde `i`: sus listas y
// textos de esas claves, unidos con blancos, o null
const CLAVES_DE_COMANDO = ['cmd', 'args', 'command', 'argv'];
function objetoDelCodigo(c, i) {
  if (c[i] !== '{' || sinPasos()) return null;
  let nivel = 0;
  let fin = i;
  for (; fin < c.length && fin - i < 4096; fin++) {
    if (c[fin] === '{') nivel++;
    else if (c[fin] === '}') { nivel -= 1; if (nivel === 0) break; }
  }
  pasosDelCodigo -= fin - i;
  const cuerpo = c.slice(i, fin + 1);
  const partes = [];
  for (const clave of CLAVES_DE_COMANDO) {
    for (let k = cuerpo.indexOf(clave); k >= 0 && !sinPasos(); k = cuerpo.indexOf(clave, k + 1)) {
      pasosDelCodigo -= 16;
      if (/\w/.test(cuerpo[k - 1] || '') || /\w/.test(cuerpo[k + clave.length] || '')) continue;
      let j = k + clave.length;
      if (cuerpo[j] === '\x22' || cuerpo[j] === '\x27') j++;
      while (j < cuerpo.length && /\s/.test(cuerpo[j])) j++;
      if (cuerpo[j] !== ':') continue;
      j++;
      while (j < cuerpo.length && /\s/.test(cuerpo[j])) j++;
      const v = valorDelCodigo(cuerpo, j);
      if (v && v.texto.trim()) partes.push(v.texto);
      else {
        const nombre = variableDelCodigo(cuerpo, j);
        if (nombre) partes.push(...valoresDeVariableDelCodigo(c, nombre));
      }
    }
  }
  return partes.length ? { texto: partes.join(' '), fin: fin + 1 } : null;
}
// Los textos entre comillas que van pegados a un `|` en un programa de awk: la tubería de awk corre ese comando. Una
// variable pegada al `|` (`c | getline`, `print x | c`) corre el texto que el programa le asigna
const PALABRAS_DE_AWK = new Set(['getline', 'print', 'printf', 'close', 'while', 'if', 'for', 'in', 'BEGIN', 'END']);
function textosJuntoATuberia(codigo) {
  return conPasos(() => textosJuntoATuberiaSinTope(String(codigo)));
}
function textosJuntoATuberiaSinTope(c) {
  const out = [];
  out.incompleto = false;
  for (let i = 0; i < c.length && out.length < MAX_TEXTOS_DEL_CODIGO && !sinPasos(); i++) {
    if (c[i] === '|' && c[i + 1] !== '|' && c[i - 1] !== '|') {
      let a = i - 1;
      while (a >= 0 && /\s/.test(c[a])) a--;
      // `(c) | getline`: el nombre entre paréntesis
      if (c[a] === ')') { a--; while (a >= 0 && /\s/.test(c[a])) a--; }
      let ini = a;
      while (ini >= 0 && /\w/.test(c[ini]) && a - ini < 64) ini--;
      let d = i + 1;
      while (d < c.length && /\s/.test(c[d])) d++;
      let finD = d;
      while (finD < c.length && /\w/.test(c[finD]) && finD - d < 64) finD++;
      for (const nombre of [c.slice(ini + 1, a + 1), c.slice(d, finD)]) {
        if (!/^[A-Za-z_]\w*$/.test(nombre) || PALABRAS_DE_AWK.has(nombre)) continue;
        const valores = valoresDeVariableDelCodigo(c, nombre);
        if (valores.incompleto) out.incompleto = true;
        out.push(...valores);
      }
      continue;
    }
    if (c[i] !== '"') continue;
    const t = textoDelCodigo(c, i);
    if (!t) break;
    let antes = i - 1;
    while (antes >= 0 && /\s/.test(c[antes])) antes--;
    let despues = t.fin;
    while (despues < c.length && /\s/.test(c[despues])) despues++;
    if (c[antes] === '|' || c[despues] === '|') out.push(t.texto);
    i = t.fin - 1;
  }
  return out;
}
// Los textos entre comillas invertidas del código: en ruby, perl, php y julia corren un comando, y en javascript el `$`
// pegado (`` $`…` ``) es el shell de bun o de zx
// Se toman sólo los que nombran un cliente de base o un programa que corre otro: un texto de javascript (`${a}-${b}`) no
// es un comando, y contarlo llenaba el tope de textos y volvía opaco un código común
const CORREN_TEXTO_DE_COMANDO = /(?:^|[\s;|&(])(?:sudo|env|ssh|eval|bash|sh|zsh|pwsh|powershell|python3?|node|perl|ruby|cmd)(?:\s|$)/;
function textosEntreComillasInvertidas(c) {
  const out = [];
  out.incompleto = false;
  for (let i = c.indexOf('\x60'); i >= 0; i = c.indexOf('\x60', i + 1)) {
    const t = textoDelCodigo(c, i);
    if (!t) break;
    i = t.fin - 1;
    const sinBarras = t.texto.replace(/\\/g, '');
    if (!NOMBRA_CLIENTE.test(sinBarras) && !CORREN_TEXTO_DE_COMANDO.test(sinBarras)) continue;
    if (out.length >= MAX_TEXTOS_DEL_CODIGO) { out.incompleto = true; break; }
    out.push(t.texto);
  }
  return out;
}
function comandosDelCodigo(codigo) {
  return conPasos(() => comandosDelCodigoSinTope(codigo));
}
function comandosDelCodigoSinTope(codigo) {
  const c = String(codigo);
  const out = [];
  out.incompleto = false;
  for (const nombre of LLAMADAS_AL_SHELL) {
    for (let k = c.indexOf(nombre); k >= 0; k = c.indexOf(nombre, k + 1)) {
      if (out.length >= MAX_TEXTOS_DEL_CODIGO) { out.incompleto = true; break; }
      if (sinPasos() || vencido()) { out.incompleto = true; return out; }
      if (/[\w$]/.test(c[k - 1] || '') || /[\w$]/.test(c[k + nombre.length] || '')) continue;
      let i = k + nombre.length;
      // execa 5, el módulo entero: `execa.sync(…)`, `execa.command('…')`, `execa.commandSync('…')`, `execa.node(…)` (T-1888)
      if (nombre === 'execa') {
        const metodo = /^\.(?:commandSync|command|sync|node)(?!\w)/.exec(c.slice(i, i + 16));
        if (metodo) i += metodo[0].length;
      }
      while (i < c.length && /\s/.test(c[i])) i++;
      const abre = c[i];
      if (CON_PARENTESIS.has(nombre) && abre !== '(' && abre !== '\x22' && abre !== '\x27') continue;
      // `qx(…)`, `qx{…}`, `%x(…)`: el comando va entre esos signos
      if ((nombre === 'qx' || nombre === '%x') && /[({[<]/.test(abre)) {
        const cierra = { '(': ')', '{': '}', '[': ']', '<': '>' }[abre];
        const fin = c.indexOf(cierra, i + 1);
        if (fin > i) out.push(c.slice(i + 1, fin));
        continue;
      }
      if (abre === '(') i++;
      while (i < c.length && /\s/.test(c[i])) i++;
      // un nombre de argumento delante (`args=`, `cmd=`, `command:`)
      const conNombre = /^[A-Za-z_]\w*\s*[=:](?!=)/.exec(c.slice(i, i + 40));
      if (conNombre) { i += conNombre[0].length; while (i < c.length && /\s/.test(c[i])) i++; }
      const lista = (textoDelCodigo(c, i) ? null : valorDelCodigo(c, i)) || objetoDelCodigo(c, i);
      if (lista) { if (lista.texto.trim()) out.push(lista.texto); continue; }
      // `os.spawnlp(os.P_WAIT, 'sqlcmd', …)`: un modo delante del programa
      if (/^spawn[lv]/.test(nombre) && !textoDelCodigo(c, i)) {
        const coma = c.indexOf(',', i);
        if (coma > i && coma - i < 40) { i = coma + 1; while (i < c.length && /\s/.test(c[i])) i++; }
      }
      // el comando guardado antes en una variable (`cmd = '…'; os.system(cmd)`): lo que el código le asigna
      const variable = variableDelCodigo(c, i);
      if (variable) {
        const valores = valoresDeVariableDelCodigo(c, variable);
        if (valores.incompleto) out.incompleto = true;
        out.push(...valores);
        // el programa en la variable y sus argumentos en una lista detrás (`os.posix_spawn(p, [p, '-S', …], env)`): la
        // lista se lee también, como la de `subprocess.run([p, …])` (T-1888)
        const enTexto = textoDelCodigo(c, i);
        let m = enTexto ? enTexto.fin : i + variable.length;
        while (m < c.length && /\s/.test(c[m])) m++;
        if (c[m] === ',') {
          m++;
          while (m < c.length && /\s/.test(c[m])) m++;
          const trasLaVariable = c[m] === '[' || c[m] === '(' ? listaDelCodigo(c, m) : null;
          if (trasLaVariable && trasLaVariable.texto.trim()) out.push(trasLaVariable.texto);
        }
        continue;
      }
      const t = textoDelCodigo(c, i);
      if (!t || !t.texto.trim()) continue;
      // `execFileSync('sqlcmd', ['-S', …])`: el programa y después su lista; `exec "sqlcmd", "-S", …` de perl: los
      // textos seguidos, separados por comas
      const palabrasJuntas = [t.texto];
      // con argumentos detrás, cada uno es una palabra del programa: se citan (una lista ya viene citada). Solo, el texto
      // es el comando entero que corre un shell (`system('sqlcmd -S …')`), y va tal cual (T-1888)
      const junta = () => (palabrasJuntas.length > 1 ? [citarElemento(palabrasJuntas[0]), ...palabrasJuntas.slice(1)].join(' ') : palabrasJuntas[0]);
      let j = t.fin;
      for (let n = 0; n < 64; n++) {
        let k2 = j;
        while (k2 < c.length && /\s/.test(c[k2])) k2++;
        if (c[k2] !== ',') break;
        k2++;
        while (k2 < c.length && /\s/.test(c[k2])) k2++;
        const lista2 = (textoDelCodigo(c, k2) ? null : valorDelCodigo(c, k2)) || objetoDelCodigo(c, k2);
        if (lista2) { palabrasJuntas.push(lista2.texto); break; }
        const t2 = textoDelCodigo(c, k2);
        const variable2 = variableDelCodigo(c, k2);
        if (variable2) {
          // lo que resuelve la variable se lee además, aparte: el programa solo se sigue juzgando como siempre, porque
          // el nombre pudo ligarse a otro valor (un parámetro de función, un `for … of`) que este recorrido no sigue
          const valores = valoresDeVariableDelCodigo(c, variable2);
          if (valores.incompleto) out.incompleto = true;
          for (const v of valores) out.push(`${palabrasJuntas.length > 1 ? junta() : palabrasJuntas[0]} ${v}`);
          break;
        }
        // entre paréntesis, cada argumento hasta su coma, armado por partes como en una lista (`'-' + 'S'`) (T-1888)
        // Un argumento que no es un texto (un objeto de opciones, un `nombre=valor`, una función de vuelta) no es una palabra
        // del programa: ahí termina la lista, como antes
        if (abre === '(') {
          if (c[k2] === '{' || /^[A-Za-z_]\w*\s*=(?![=>])/.test(c.slice(k2, k2 + 40))) break;
          const e = elementoDeLista(c, k2, ')');
          if (!e || /^\$\{?DESCONOCIDO\}?$/.test(e.texto)) break;
          palabrasJuntas.push(citarElemento(e.texto));
          j = e.fin;
          continue;
        }
        if (!t2) break;
        palabrasJuntas.push(citarElemento(t2.texto));
        j = t2.fin;
      }
      out.push(junta());
      // el primer texto con blancos puede ser el comando entero que corre un shell (`execSync('sqlcmd -S …', algo)`): se
      // lee también solo, así un argumento de más no lo esconde adentro de una palabra citada
      if (palabrasJuntas.length > 1 && /\s/.test(palabrasJuntas[0])) out.push(palabrasJuntas[0]);
    }
  }
  const invertidas = textosEntreComillasInvertidas(c);
  if (invertidas.incompleto) out.incompleto = true;
  for (const pasado of invertidas) {
    if (out.length >= 2 * MAX_TEXTOS_DEL_CODIGO) { out.incompleto = true; break; }
    out.push(pasado);
  }
  return out;
}

// Los archivos que escribe el código de un intérprete, con lo que les escribe (T-1888): `open('<ruta>', 'w').write('…')`
// y `with open(…, 'w') as f:` con su `.write(…)` (python), `Path('<ruta>').write_text('…')`, `writeFileSync('<ruta>',
// '…')` y compañía (node), `File.write('<ruta>', '…')` (ruby) y `file_put_contents` (php). El texto que no es un texto
// escrito (una variable, una suma con algo que no se sabe) es null: lo escrito no se ve. Una ruta que no es un texto no
// se empareja con nada. Lo lee `textosEscondidos`, que cruza cada ruta con lo que el comando corre por un shell
const ESCRIBEN_ARCHIVO = ['writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'File.write', 'IO.write',
  'file_put_contents'];
function escriturasDelCodigo(codigo) {
  return conPasos(() => {
    const c = String(codigo);
    const out = [];
    const saltar = (k) => { while (k < c.length && /\s/.test(c[k])) k++; return k; };
    // el texto de un argumento desde `k`, armado por partes como en una lista; `undefined` si no hay argumento
    const argumento = (k, cierre) => {
      const e = elementoDeLista(c, saltar(k), cierre);
      if (!e) return { texto: null, fin: k };
      return { texto: /\$\{?DESCONOCIDO\}?/.test(e.texto) ? null : e.texto, fin: e.fin };
    };
    out.incompleto = false;
    // más escrituras que el tope: las que quedan no se leyeron, y eso se dice (`incompleto`), no se calla
    const anotar = (e) => { if (out.length >= MAX_TEXTOS_DEL_CODIGO) out.incompleto = true; else out.push(e); };
    const sigue = () => !out.incompleto && !sinPasos();
    // la ruta que no es un texto (`open(p, 'w')`, `writeFileSync(f, …)`) queda en null: puede ser cualquier archivo
    for (const nombre of ESCRIBEN_ARCHIVO) {
      for (let k = c.indexOf(nombre); k >= 0 && sigue(); k = c.indexOf(nombre, k + 1)) {
        if (/[\w$]/.test(c[k - 1] || '') || /\w/.test(c[k + nombre.length] || '')) continue;
        const i = saltar(k + nombre.length);
        if (c[i] !== '(') continue;
        const ruta = argumento(i + 1, ')');
        if (c[ruta.fin] !== ',') { anotar({ ruta: ruta.texto, texto: null }); continue; }
        anotar({ ruta: ruta.texto, texto: argumento(ruta.fin + 1, ')').texto });
      }
    }
    // python: `open(ruta, 'w')` y el primer `.write(` que sigue; `Path(ruta).write_text(…)`. Un modo que no se lee
    // (`mode=m`) puede ser de escritura
    for (let k = c.indexOf('open('); k >= 0 && sigue(); k = c.indexOf('open(', k + 1)) {
      if (/[\w$]/.test(c[k - 1] || '')) continue;
      const ruta = argumento(k + 'open('.length, ')');
      if (c[ruta.fin] !== ',') continue;                                   // sin modo: se lee
      const modo = argumento(ruta.fin + 1, ')');
      if (modo.texto !== null && !/[wax+]/.test(modo.texto)) continue;
      // un solo `.write(` en el código: es lo que se escribe. Con varios (o `.writelines(`) no se sabe cuál va a qué archivo
      // ni en qué orden: lo escrito no se ve (T-1888)
      const w = c.indexOf('.write(', modo.fin);
      const unoSolo = modo.texto !== null && w >= 0 && c.indexOf('.write(', w + 1) < 0 && c.indexOf('.write(') === w && !c.includes('.writelines(');
      anotar({ ruta: ruta.texto, texto: unoSolo ? argumento(w + '.write('.length, ')').texto : null });
    }
    for (let k = c.indexOf('.write_text('); k >= 0 && sigue(); k = c.indexOf('.write_text(', k + 1)) {
      const texto = argumento(k + '.write_text('.length, ')').texto;
      const p = c.lastIndexOf('Path(', k);
      const ruta = p < 0 ? null : argumento(p + 'Path('.length, ')');
      // la ruta escrita pegada al `.write_text(`, o una que no se sabe (`p.write_text(…)`)
      const pegada = ruta && ruta.texto && c[ruta.fin] === ')' && saltar(ruta.fin + 1) === k;
      anotar({ ruta: pegada ? ruta.texto : null, texto });
    }
    return out;
  });
}

// El cliente de base que nombra una palabra, o null: como lo deja el shell, que se come la barra de escape (`s\qlcmd`
// corre sqlcmd), o como una ruta de Windows con barras invertidas (`C:\Tools\SQLCMD.EXE`, desde PowerShell o cmd)
function nombreDeClienteEn(w) {
  // la tercera, las dos cosas: Git Bash deja `C:\\Tools\\s\qlcmd.exe` en `C:\Tools\sqlcmd.exe`
  const formas = [basename(w), String(w).split(/[\\/]/).pop(), String(w).replace(/\\(.)/g, '$1').split(/[\\/]/).pop()]
    .map((x) => String(x).toLowerCase().replace(/\.exe$/, ''));
  return formas.find((x) => FORMAS_DE_SERVIDOR[x] || CLIENTES[x]) || null;
}

/**
 * Las palabras de un tramo con sus llaves abiertas, como las abre el shell antes de correr el programa, para buscar en
 * ellas el cliente de base. `sq{l,l}cmd -S <servidor>` corre `sqlcmd sqlcmd -S <servidor>`: leído tal cual, el nombre
 * partido no era ningún cliente y el comando pasaba sin mirar su servidor (T-1097).
 *  - `palabras`: la palabra con una llave sin escapar que, abierta, da un cliente, cambiada por las que salen de abrirla;
 *    las demás, como estaban (las llaves de un argumento, como el servidor, se juzgan aparte, como siempre). Las palabras
 *    ya vienen sin comillas, así que una llave que iba entre comillas también se abre: del lado del freno.
 *  - `dudosos`: la palabra con llaves que no se pudo abrir del todo (una variable adentro, demasiadas copias, el
 *    reloj), con los clientes que podría nombrar: en posición de programa, los que su patrón alcanza; en otra posición
 *    (detrás de `flock`, `timeout -s KILL 5` o `sudo --user root` también corre), sólo si una alternativa es el nombre
 *    exacto de un cliente. Se mira su servidor como el de
 *    cualquiera de esos clientes: frena si nombra uno de producción o uno desconocido. Si no trae ningún servidor, no
 *    frena por eso, salvo que esté en `exactos`. Una palabra que sólo da comodines (`{$A,}`) es como `$A`: no se adivina.
 *  - `exactos`: las dudosas con una alternativa que es el nombre exacto de un cliente (`{sqlcmd,$X}`): sin servidor
 *    frenan como el cliente escrito entero, que toma el servidor del entorno.
 * @returns {{ palabras: string[], dudosos: Map<number, string[]>, exactos: Set<number> }}
 */
// `${` abre una variable, no unas llaves: una ruta con `${TOOLS}/` delante del cliente se lee como siempre
const LLAVE_SIN_ESCAPAR = /(?:^|[^\\$])(?:\\\\)*\{/;
function llavesAbiertas(t) {
  const palabras = []; const dudosos = new Map(); const exactos = new Set();
  if (!t.some((w) => LLAVE_SIN_ESCAPAR.test(String(w)))) return { palabras: t, dudosos, exactos };
  const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const nombres = Object.keys(FORMAS_DE_SERVIDOR);
  // la posición del programa: la primera palabra, o la que queda detrás de los envoltorios (`stdbuf -o0`, `xargs`…)
  const delPrograma = t.length - sinEnvoltorios(t).length;
  for (const [k, w] of t.entries()) {
    // la palabra que tal cual ya nombra un cliente se lee como siempre (con la regla del cliente sin servidor)
    if (!LLAVE_SIN_ESCAPAR.test(String(w)) || CLIENTES[nombreDeClienteEn(w)]) { palabras.push(w); continue; }
    let e = null;
    try { e = sp.expandWord(String(w), { budget: new sp.ExpansionBudget(MAX_PATRONES), expired: vencido }); } catch { e = null; }
    if (e && !e.undecidable && !e.exhausted && !e.unknown && !e.glob && e.patterns.length) {
      // una alternativa vacía sin comillas no llega al programa: `{,x}` deja `x` como primera palabra
      const abiertas = e.patterns.map((p) => sp.patternToLiteral(p)).filter((x) => x !== '');
      if (abiertas.some((x) => CLIENTES[nombreDeClienteEn(x)])) palabras.push(...abiertas);
      else palabras.push(w);
      continue;
    }
    palabras.push(w);
    const posibles = new Set();
    // con demasiadas copias (`{sqlcmd,{,}{,}…}`) la lectura gruesa da sólo comodines: el nombre exacto de un cliente
    // entre los pedazos de la palabra cuenta igual, en cualquier posición
    const pedazos = !e || e.exhausted || e.undecidable ? String(w).split(/[{},]/).filter(Boolean) : [];
    for (const pedazo of pedazos) {
      const n = nombreDeClienteEn(pedazo);
      if (FORMAS_DE_SERVIDOR[n]) posibles.add(n);
    }
    // una alternativa que es el nombre exacto de un cliente (`{sqlcmd,$X}`, `sq{l,$X}cmd`): sin servidor, frena como el
    // cliente escrito entero, que toma el servidor del entorno
    const literales = e ? e.patterns.filter((p) => sp.patternIsLiteral(p)).map((p) => sp.patternToLiteral(p)) : [];
    if ([...literales, ...pedazos].some((x) => FORMAS_DE_SERVIDOR[nombreDeClienteEn(x)])) exactos.add(palabras.length - 1);
    // Fuera de la posición del programa, sólo la palabra que no se pudo abrir (una variable, el presupuesto) y que
    // abierta da el nombre exacto de un cliente (`flock /tmp/l {sqlcmd,$X} -S …`): un comodín con llaves de un argumento
    // (`find . -name '*{sql,dump}*' -size +1M`, `rg -g '{sql,db}*' -S`) no es un cliente
    if (k !== 0 && k !== delPrograma) {
      for (const p of (e && (e.unknown || e.undecidable) ? e.patterns : [])) {
        if (!sp.patternIsLiteral(p)) continue;
        const n = nombreDeClienteEn(sp.patternToLiteral(p));
        if (FORMAS_DE_SERVIDOR[n]) posibles.add(n);
      }
      if (posibles.size) dudosos.set(palabras.length - 1, [...posibles]);
      continue;
    }
    for (const p of (e ? e.patterns : [String(w).replace(/[{},]/g, '*')])) {
      const base = String(p).split('/').pop();
      // el nombre del programa hecho sólo de comodines (`{$A,}`, `${R}/${T}`) es como `$A`: no se adivina
      if (/^[*?\\]*$/.test(base)) continue;
      let re;
      // un patrón que no se deja leer puede ser cualquier cliente: del lado del freno
      try { re = sp.patternToRegExp(base, { nocase: true }); } catch { for (const n of nombres) posibles.add(n); continue; }
      for (const n of nombres) if (re.test(n) || re.test(`${n}.exe`)) posibles.add(n);
    }
    if (posibles.size) dudosos.set(palabras.length - 1, [...posibles]);
  }
  return { palabras, dudosos, exactos };
}

// Programas que corren, en otras máquinas o en otra sesión, el comando que reciben en una palabra con blancos
// (`pdsh -w h 'sqlcmd …'`, `ansible all -a 'sqlcmd …'`, `tmux new-session -d '…'`): cada una de esas palabras se lee
const LANZADORES_DE_TEXTO = new Set(['pdsh', 'pssh', 'parallel-ssh', 'ansible', 'runas', 'psexec', 'psexec64', 'paexec',
  'parallel', 'tmux', 'screen', 'nohup', 'setsid', 'at', 'batch', 'chronic', 'unbuffer', 'expect']);
// ¿El texto es sólo variables o sustituciones (`$CMD`, `"$(cat x)"`)? Lo que corre no se ve. Se mira palabra por palabra
// con el lector del shell, sin una expresión que pueda volver atrás sin fin
function soloExpansiones(texto) {
  const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  let palabras;
  try { palabras = sp.splitWords(String(texto)); } catch { return false; }
  return palabras.length > 0 && palabras.every((w) => {
    try {
      const e = sp.expandWord(w, { budget: new sp.ExpansionBudget(16) });
      return e.unknown && e.patterns.every((p) => /^\*+$/.test(p));
    } catch { return false; }
  });
}

// Las opciones de ssh que llevan un valor aparte (`-p 22`, `-i clave`, `-o Opcion=x`): lo que sigue a esas opciones es el
// servidor, y lo de después, el comando que corre del otro lado
const SSH_CON_VALOR = 'BbcDEeFIiJLlmOoPpQRSWw';
// El valor de una opción (`-c x`, `-qc x`, `--command x`, `--command=x`; con `pegado`, también `-cx`), o null. Con
// `soloOpciones` se deja de buscar en la primera palabra que no es una opción (en `sh guion.sh -c x`, `-c` es del guion)
function valorDeOpcion(t, desde, letra, largas, { pegado = true, soloOpciones = false } = {}) {
  for (let i = desde; i < t.length; i++) {
    const w = String(t[i]);
    if (w === '--' || (soloOpciones && !w.startsWith('-'))) return null;
    const larga = /^(--[A-Za-z-]+)(?:=(.*))?$/.exec(w);
    if (larga && largas.includes(larga[1])) return larga[2] !== undefined ? larga[2] : (t[i + 1] === undefined ? null : String(t[i + 1]));
    if (letra && /^-[A-Za-z]+$/.test(w) && w.endsWith(letra)) return t[i + 1] === undefined ? null : String(t[i + 1]);
    // pegado: las letras de otras opciones, la letra y el valor (`-qcx`)
    const k = letra ? w.indexOf(letra) : -1;
    if (pegado && !w.startsWith('--') && k > 0 && k < w.length - 1 && /^-[A-Za-z]*$/.test(w.slice(0, k))) return w.slice(k + 1);
  }
  return null;
}
/**
 * Los comandos que este tramo le pasa a otro programa para que los corra (T-920): lo de después del servidor en `ssh`
 * (ssh une sus palabras con espacios y se las da al shell del otro lado), lo de después de `/c` en `cmd`, el valor de
 * `-c` en `script`, `su`, `runuser` y `flock`, lo que `watch` corre, y el `-c` de un shell que no está al principio del
 * tramo (`docker exec x sh -c '…'`, `kubectl exec p -- bash -c '…'`).
 * @returns {string[]}
 */
function comandosQuePasaAOtroPrograma(t) {
  const out = [];
  // en cualquier lugar del tramo, como se buscan los clientes: detrás de `sshpass -p x`, `xargs`, `parallel`…
  for (let p = 0; p < t.length; p++) {
    const prog = nombreDePrograma(t[p]);
    const r = t.slice(p);
    if (prog === 'ssh' || prog === 'autossh' || prog === 'slogin' || prog === 'rsh') {
      // las opciones van antes del servidor y también después (`ssh host -t '…'`)
      const conValor = prog === 'autossh' ? `${SSH_CON_VALOR}M` : SSH_CON_VALOR;
      const saltar = (i) => {
        while (i < r.length && /^-/.test(String(r[i]))) {
          const w = String(r[i]);
          if (w === '--') return i + 1;
          let k = 1;
          for (; k < w.length && !conValor.includes(w[k]); k++);
          i += k < w.length && k === w.length - 1 ? 2 : 1;     // `-p 22`, `-tp 22`: el valor va aparte
        }
        return i;
      };
      const servidor = saltar(1);
      const comando = saltar(servidor + 1);
      if (comando < r.length) out.push(r.slice(comando).join(' '));
    } else if (prog === 'cmd') {
      // `/c`, `/k` o `/r`, también con la barra doble de Git Bash (`//c`), junto a otras (`/q/c`) o pegado al comando
      const k = r.findIndex((w, n) => n > 0 && /^(?:\/{1,2}[a-z](?::[^/\s]*)?)*\/{1,2}[ckr]/i.test(String(w)));
      if (k > 0) {
        const w = String(r[k]);
        const resto = w.replace(/^(?:\/{1,2}[a-z](?::[^/\s]*)?)*?\/{1,2}[ckr]/i, '');
        out.push([resto, ...r.slice(k + 1)].filter((x) => x !== '').join(' '));
      }
    } else if (prog === 'vagrant' && String(r[1]) === 'ssh') {
      const v = valorDeOpcion(r, 2, 'c', ['--command']);
      if (v !== null) out.push(v);
    } else if (prog === 'sg') {
      const v = valorDeOpcion(r, 2, 'c', []);
      if (v !== null) out.push(v);
      else if (r.length > 2) out.push(r.slice(2).join(' '));
    } else if (prog === 'expect') {
      // el programa de `-c` va entero aunque no lleve blancos (`expect -c spawn\ …`)
      const v = valorDeOpcion(r, 1, 'c', [], { pegado: false, soloOpciones: true });
      if (v !== null) out.push(tclComoShell(v));
      for (const w of r.slice(1)) if (/\s/.test(String(w))) out.push(String(w));
    } else if (prog === 'send' || prog === 'exp_send') {
      // lo que expect escribe en el programa que abrió (un shell, un ssh): el fin de renglón `\r` o `\n` es un Enter
      let i = 1;
      while (i < r.length && /^-/.test(String(r[i]))) { if (String(r[i]) === '--') { i++; break; } i += String(r[i]) === '-i' ? 2 : 1; }
      for (const w of r.slice(i)) out.push(String(w).split('\\r').join(' ').split('\\n').join(' '));
    } else if (LANZADORES_DE_TEXTO.has(prog) || ENVOLTORIO_DE_PARALLEL.test(prog)) {
      for (const w of r.slice(1)) if (/\s/.test(String(w))) out.push(String(w));
    } else if (prog === 'wsl') {
      let i = 1;
      while (i < r.length && /^-/.test(String(r[i]))) {
        const w = String(r[i]);
        if (w === '--' || w === '-e' || w === '--exec') { i++; break; }
        i += /^(?:-d|--distribution|-u|--user|--cd)$/.test(w) ? 2 : 1;
      }
      if (i < r.length) out.push(r.slice(i).join(' '));
    } else if (prog === 'script' || prog === 'flock') {
      const v = valorDeOpcion(r, 1, 'c', ['--command']);
      if (v !== null) out.push(v);
    } else if (prog === 'su' || prog === 'runuser') {
      const v = valorDeOpcion(r, 1, 'c', ['--command', '--session-command']);
      if (v !== null) out.push(v);
    } else if (prog === 'watch') {
      let i = 1;
      while (i < r.length && /^-/.test(String(r[i]))) i += /^(?:-n|--interval)$/.test(String(r[i])) ? 2 : 1;
      if (i < r.length) out.push(r.slice(i).join(' '));
    }
  }
  // el valor de `--command` de cualquier programa (las herramientas de nube que abren un ssh, `vagrant ssh`): un comando
  const conCommand = valorDeOpcion(t, 1, '', ['--command']);
  if (conCommand !== null) out.push(conCommand);
  // un shell más adentro del tramo: su `-c`
  for (let i = 1; i < t.length; i++) {
    if (!SHELLS_CON_C.has(nombreDePrograma(t[i]))) continue;
    const v = comandoDeShell(t, i);
    if (v !== null) out.push(v);
  }
  return out;
}

// Los programas que corren el que les sigue tal cual (`sudo bash <(…)`, `env bash <(…)`)
const ENVOLTORIOS_DE_GUION = new Set(['sudo', 'doas', 'env', 'command', 'exec', 'builtin', 'nice', 'nohup', 'time', 'stdbuf',
  'setsid', 'ionice', 'caffeinate']);
// Un programa de expect (Tcl) con sus llaves como comillas (`spawn {sqlcmd} -S …`, `send {…}`), para leerlo como shell.
// Si ya trae comillas simples, queda como está
const tclComoShell = (texto) => {
  const v = String(texto);
  return v.includes('\x27') ? v : v.split('{').join('\x27').split('}').join('\x27');
};
// Una palabra escrita para que el shell la lea entera (entre comillas simples si hace falta)
const citarParaShell = (w) => {
  const q = '\x27';
  return /^[\w@%+=:,./-]+$/.test(String(w)) ? String(w) : q + String(w).split(q).join(q + '\\' + q + q) + q;
};
// Las opciones de deno que llevan su valor aparte
const DENO_CON_VALOR = new Set(['--ext', '--location', '--seed', '--v8-flags', '--import-map', '--config', '-c', '--lock',
  '--env-file', '--inspect-wait']);
// Las claves de la configuración de git cuyo valor es un comando que git le pasa al shell
const GIT_CLAVES_QUE_CORREN = new Set(['core.pager', 'core.editor', 'core.sshcommand', 'core.fsmonitor', 'core.askpass',
  'sequence.editor', 'diff.external', 'gpg.program', 'gpg.ssh.program', 'gpg.x509.program', 'credential.helper',
  'sendemail.sendmailcmd', 'sendemail.smtpserver', 'web.browser', 'merge.tool', 'mergetool.cmd', 'difftool.cmd',
  'uploadpack.packobjectshook']);
// Las opciones de `git config` que llevan su valor aparte (el archivo, el blob, el tipo…)
const GIT_CONFIG_CON_VALOR = new Set(['-f', '--file', '--blob', '--type', '--default', '--comment', '--value', '--url']);
// La última parte de una clave de git cuyo valor es un comando o un programa (`credential.<url>.helper`,
// `gpg.<formato>.program`, `mergetool.<x>.path`, `browser.<x>.cmd`, `filter.<x>.clean`, `submodule.<x>.update`)
const GIT_ULTIMAS_QUE_CORREN = new Set(['helper', 'program', 'path', 'cmd', 'command', 'update', 'clean', 'smudge',
  'process', 'textconv', 'driver', 'gitproxy', 'sshcommand', 'pager', 'editor', 'askpass', 'fsmonitor', 'external',
  'browser', 'receivepack', 'uploadpack', 'proxycommand']);
/** El comando que corre una clave de la configuración de git con ese valor, o null si no corre ninguno. */
function comandoDeConfiguracionDeGit(clave, valor) {
  const k = String(clave).toLowerCase();
  const v = String(valor).trimStart();
  if (k.startsWith('alias.')) return v[0] === '!' ? v.slice(1) : null;
  if (GIT_CLAVES_QUE_CORREN.has(k) || k.startsWith('pager.')) return v[0] === '!' ? v.slice(1) : v;
  const partes = k.split('.');
  if (partes.length >= 2 && GIT_ULTIMAS_QUE_CORREN.has(partes[partes.length - 1])) return v[0] === '!' ? v.slice(1) : v;
  return null;
}

/**
 * Lo que corre un `xargs` (o un `parallel`) que está en `t[i]`: las palabras del programa, si reemplaza un marcador con lo
 * que recibe (`-I {}`, `--replace`; en parallel, un `{}` escrito) y si lee de un archivo (`-a`) en lugar de la entrada.
 * @returns {{ resto: string[], reemplaza: boolean, archivo: boolean }}
 */
function loQueCorreXargs(t, i, valoresDeParallel = false) {
  const prog = nombreDePrograma(t[i]);
  // de un `parset`, la primera palabra es el nombre de su variable, no lo que corre; sus opciones van antes o después (T-1497)
  if (ENVOLTORIO_DE_PARALLEL.test(prog)) t = [...t.slice(0, i + 1), ...sinVariableDeParset(prog, t.slice(i + 1).map(String))];
  let reemplaza = false;
  let marcador = '{}';
  let archivo = false;
  let k = i + 1;
  while (k < t.length && /^-/.test(String(t[k]))) {
    const w = String(t[k]);
    if (w === '--') { k++; break; }
    if (/^-[IJ]$/.test(w)) { reemplaza = true; marcador = String(t[k + 1] === undefined ? '{}' : t[k + 1]); k += 2; continue; }
    if (/^-[IJ]./.test(w)) { reemplaza = true; marcador = w.slice(2); k++; continue; }
    if (/^-i/.test(w)) { reemplaza = true; marcador = w.length > 2 ? w.slice(2) : '{}'; k++; continue; }
    if (/^-a/.test(w)) archivo = true;
    if (w.startsWith('--')) {
      // las largas de GNU, también abreviadas mientras no sean ambiguas (`--max-a 2`)
      const [nombre, pegado] = w.slice(2).split('=');
      const exacta = Object.prototype.hasOwnProperty.call(XARGS_LARGAS, nombre) ? [nombre] : [];
      const largas = exacta.length ? exacta : Object.keys(XARGS_LARGAS).filter((x) => x.startsWith(nombre));
      if (largas.length === 1 && largas[0] === 'replace') { reemplaza = true; marcador = pegado || '{}'; }
      if (largas.length === 1 && largas[0] === 'arg-file') archivo = true;
      k += largas.length === 1 && XARGS_LARGAS[largas[0]] && pegado === undefined ? 2 : 1;
      continue;
    }
    k += XARGS_CON_ARGUMENTO.test(w) || (valoresDeParallel && parallelConValor(w)) ? 2 : 1;
  }
  const resto = t.slice(k).map(String);
  if (esParallel(prog) && resto.some((w) => /\{[^\s{}]*\}/.test(w))) reemplaza = true;
  return { resto, reemplaza, marcador, archivo };
}

/**
 * Los textos que este comando va a EJECUTAR y que no están a la vista: el argumento de `-c`/`-e`, el
 * cuerpo de un heredoc, y el contenido de un script que el comando corre.
 * @returns {string[]}
 */
function textosEscondidos(cmd, partes, tokens, PREFIJOS, vars = {}, expandir = null) {
  const fs = require('fs');
  const out = [];
  // `shell`: el texto se ejecuta como comandos de shell (y entonces sus rutas son destinos de
  // escritura de verdad). El cuerpo de un heredoc de python, o un YAML, NO lo es: sus rutas son
  // datos, y tratarlas como escrituras frenaba editar un pipeline que menciona `.tycon/**` en su
  // lista de disparadores — medido sobre 4.000 comandos reales (2026-09-15).
  // El cuerpo de un heredoc REDIRIGIDO a un archivo (`cat > x <<EOF`, `tee x <<EOF`) tampoco: es el
  // contenido del archivo. Lo decide `heredocAlimentaShell` (2026-09-16); el destino de esa
  // redirección lo juzga `escrituraProtegida` sobre la línea del `<<`, que `sinHeredocs` conserva.
  let opaco = false;
  // `contenido`: el texto sólo se guarda en un archivo que este comando no ejecuta (`heredocSoloAArchivo`); no se lee
  // buscando servidores ni el Llavero
  // `delDisco`: lo que un archivo fuera de la carpeta temporal ya tenía antes del comando, leído porque el comando lo
  // escribe y lo corre (c2). Se juzga como siempre, salvo en el borrado en Azure por la mención suelta (ver el paso 3b)
  // las carpetas por las que pasa el comando (la del evento, sus `cd` y sus `env -C`): un texto escondido corre en una de
  // ellas, y no siempre se sabe cuál (un heredoc se lee antes que el `cd` que lo precede, el mismo `bash -c` puede ir en
  // dos carpetas), así que los guiones que corre se buscan en todas (T-1177). `aRecorrer`: los textos que un shell de
  // esta máquina corre pero que no se leen como comandos (llevan una expansión, como `bash -c 'echo $(…)'`): sólo se
  // buscan en ellos los guiones que corren
  const carpetasVistas = new Set([carpetaDelComando || process.cwd()]);
  const aRecorrer = [];
  // `claro`: el que lo agrega como código sabe que lo corre python o node (CODIGO_SIN_CONSOLA). Basta un camino que lo
  // agregue como código sin saberlo (`python3 /tmp/a; pwsh /tmp/a`) para que el texto se mire como siempre: la marca de
  // código claro es un voto de todos, no del último
  const agregar = (t, shell, contenido = false, ps = false, codigo = false, delDisco = false, claro = false) => {
    if (t === null || t === undefined) { opaco = true; return; }
    const v = String(t);
    if (!v.trim()) return;
    if (v.length > MAX_ESCONDIDO) { opaco = true; return; }
    // el mismo texto que vuelve como shell sube la marca: un heredoc a un archivo con el mismo texto que un `bash -c`
    // posterior dejaba al `bash -c` como «contenido» (pase adversarial de la 8.14 A, #42); por la misma razón, un texto
    // que llega también por otra vía deja de ser contenido, y deja de ser sólo lo que había en el disco
    const previo = out.find((x) => x.texto === v);
    if (previo) { if (shell) previo.shell = true; if (ps) previo.ps = true; if (codigo) previo.codigo = true; if (!contenido) previo.contenido = false; if (!delDisco) previo.delDisco = false; }
    else out.push({ texto: v, shell: !!shell, contenido, ps: !!ps, codigo: !!codigo, delDisco: !!delDisco });
    if (codigo) {
      const e = previo || out[out.length - 1];
      if (claro) e.codigoClaro = true; else e.codigoVetado = true;
    }
  };

  // (a) cuerpos de heredoc: `bash <<EOF … EOF` — `sinHeredocs` los borra del análisis normal. El cierre es el del shell
  // (`<<\EOF` y `<<E"OF"` cierran en `EOF`): con el delimitador tal como está escrito, lo que sigue al cierre real se
  // ejecutaba y acá se leía como cuerpo
  const { heredocs } = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  for (const h of heredocs(cmd)) {
    const shell = heredocAlimentaShell(cmd, h.indice, partes, tokens, PREFIJOS, vars, expandir);
    const linea = cmd.slice(cmd.lastIndexOf('\n', h.indice) + 1, h.indice);
    const tl = tokensDeSegmento(linea.split(/[;&|]/).pop() || '', tokens, PREFIJOS);
    const progH = tl.length ? basename(tl[0]).toLowerCase().replace(/\.exe$/, '') : '';
    agregar(h.cuerpo, shell, !shell && heredocSoloAArchivo(cmd, h.indice, partes, tokens, PREFIJOS, vars, expandir), false,
      !shell && (Boolean(INTERPRETES[progH]) || CORRE_ARCHIVO.has(progH) || (tl.length > 0 && interpreteQueLeeLaEntrada(tl))),
      false, CODIGO_SIN_CONSOLA.test(progH) && tl.slice(1).every((w) => /^-/.test(w) && !/^-[a-z]*[ce]$/i.test(w))
        && !/[\\'"`$]/.test(linea) && !/\\\r?\n$/.test(cmd.slice(0, h.indice - linea.length)));
    if (progH === 'osascript') { const e = out.find((y) => y.texto === h.cuerpo); if (e) e.osascript = true; }
    // (el último argumento: el código de un intérprete que se sabe cuál es y que no corre un cliente suelto, python o
    // node; ahí el nombre de un cliente es texto del programa, T-1763. PowerShell no: ahí el cliente corre en cualquier
    // lugar del renglón. El corte por `;`, `&` y `|` no sabe de comillas ni de barras (`pwsh - a\;python3 <<'EOF'`): con
    // una de ellas, o con algo que expande, en el renglón, no se sabe quién lee el cuerpo y se mira como siempre; tampoco
    // si el renglón anterior sigue en éste (`pwsh - \` y abajo `python3 <<'EOF'`: lo lee pwsh). Y el cuerpo es el programa
    // sólo sin un archivo ni un `-c`/`-e` delante: `python3 f.py <<'EOF'` le da el cuerpo como entrada a un guion que no se
    // sabe qué hace)
  }

  // Una palabra sin comillas con blancos escapados (`bash -c sqlcmd\ -S\ <servidor>`) le llega al programa sin las barras:
  // se lee también así, como algo que corre en otro lado (sus escrituras no se juzgan)
  const agregarSinBarras = (v, codigo = false) => {
    const s = String(v);
    if (!/\\\s/.test(s)) return;
    const limpio = desescapar(s);
    agregar(limpio, false, false, false, codigo);
    const e = out.find((y) => y.texto === limpio);
    if (e && !codigo) e.pasado = true;
  };
  // `alias x='<comando>'`: el shell corre ese texto donde el mismo comando escribe `x`, con lo que le sigue. Se lee ahí,
  // con sus argumentos (`alias s=sqlcmd; s -S <servidor>`); un alias que no se usa no corre nada
  const porAlias = (partesX, local) => {
    const alias = new Map();
    for (const { texto } of partesX) {
      const t = tokensDeSegmento(texto, tokens, PREFIJOS);
      if (!t.length) continue;
      if (nombreDePrograma(t[0]) === 'alias') {
        for (const w of t.slice(1)) {
          const k = String(w).indexOf('=');
          if (k > 0) alias.set(String(w).slice(0, k), String(w).slice(k + 1));
        }
        continue;
      }
      if (!alias.has(String(t[0]))) continue;
      const v = alias.get(String(t[0]));
      if (soloExpansiones(v)) continue;
      const usado = [v, ...t.slice(1).map(citarParaShell)].join(' ');
      agregar(usado, local);
      agregarSinBarras(usado);
    }
  };
  // Lo que un tramo corre escondido en un argumento. `local`: el tramo corre en esta máquina (no del otro lado de un ssh
  // ni en un contenedor), y entonces lo que le pasa a un shell son comandos de esta máquina. Devuelve true para `eval`
  const extraer = (t, local) => {
    const prog = basename(t[0]);
    // (b) `eval …`: todo lo que sigue es un comando
    if (prog === 'eval') { agregar(t.slice(1).join(' '), local); agregarSinBarras(t.slice(1).join(' ')); return true; }
    // (c) el argumento del intérprete (`bash -c '…'`, `python3 -c '…'`, `node -e '…'`)
    // en Windows el intérprete lleva `.exe` (`pwsh.exe`, `powershell.exe`), y PowerShell no distingue mayúsculas en sus
    // banderas (`-command`)
    const progN = nombreDePrograma(t[0]);
    const esPs = progN === 'pwsh' || progN === 'powershell';
    const banderas = INTERPRETES[progN];
    if (banderas) {
      for (let i = 1; i < t.length; i++) {
        if (!(esPs ? banderas.some((b) => b.toLowerCase() === t[i].toLowerCase()) : banderas.includes(t[i]))) continue;
        // un intérprete SIN su texto (`bash -c "$CMD"`, con la variable definida afuera) es opaco:
        // no se puede ver qué corre, y eso NO es lo mismo que «lo vi y no había nada».
        if (t[i + 1] === undefined || NO_LITERAL.test(t[i + 1])) {
          opaco = true;
          if (t[i + 1] !== undefined && local && ES_SHELL.has(prog)) aRecorrer.push(String(t[i + 1]));
          continue;
        }
        agregar(t[i + 1], local && ES_SHELL.has(prog), false, esPs, !ES_SHELL.has(prog) && !esPs);
        agregarSinBarras(t[i + 1], !ES_SHELL.has(prog) && !esPs);
      }
    }
    // el `-c` junto con otras letras (`bash -lc`, `sh -ce`) o detrás de opciones con valor (`bash -o pipefail -c`)
    if (SHELLS_CON_C.has(progN)) {
      const v = comandoDeShell(t, 0);
      if (v !== null && NO_LITERAL.test(v)) { opaco = true; if (local && ES_SHELL.has(prog)) aRecorrer.push(String(v)); }
      else if (v !== null) {
        agregar(v, local && ES_SHELL.has(prog));
        agregarSinBarras(v);
        // las palabras de después del texto son sus posiciones (`bash -c '… "$@"' _ -S <servidor>`): se leen como un
        // `set --` delante del texto
        let j = 1;
        while (j < t.length && String(t[j]) !== v) j++;
        const posiciones = t.slice(j + 2).map(String);
        if (posiciones.length && /\$\{?(?:[@*1-9]|argv)/.test(v)) {
          agregar(`set -- ${posiciones.map(citarParaShell).join(' ')}\n${v}`, local && ES_SHELL.has(prog));
        }
      }
    }
    // el programa de awk (`awk 'BEGIN{system("…")}'`): lo que le pasa al shell
    if (/^[gmn]?awk$/.test(progN)) {
      let i = 1;
      // las variables de `-v x=…` entran al programa como si las asignara él (`-v c='…'` y después `c | getline`)
      let asignadas = '';
      while (i < t.length && /^-/.test(String(t[i]))) {
        const w = String(t[i]);
        const v = w === '-v' || w === '--assign' ? t[i + 1] : (w.startsWith('-v') && w.length > 2 ? w.slice(2) : null);
        const k = v === null || v === undefined ? -1 : String(v).indexOf('=');
        if (k > 0) asignadas += `${String(v).slice(0, k)} = "${String(v).slice(k + 1).replace(/[\\"]/g, '\\$&')}"\n`;
        i += /^-[Fvfi]$|^--assign$/.test(w) ? 2 : 1;
      }
      // y las de `x=…` entre los archivos, detrás del programa
      for (const w of t.slice(i + 1).map(String)) {
        const k = w.indexOf('=');
        if (k > 0 && /^[A-Za-z_]\w*$/.test(w.slice(0, k))) asignadas += `${w.slice(0, k)} = "${w.slice(k + 1).replace(/[\\"]/g, '\\$&')}"\n`;
      }
      if (i < t.length) {
        const programa = asignadas + String(t[i]);
        const delCodigo = comandosDelCodigo(programa);
        if (delCodigo.incompleto) opaco = true;
        for (const pasado of delCodigo) agregar(pasado, false);
        // la salida o la entrada por tubería de awk (`print … | "cmd"`, `"cmd" | getline`): cada texto junto a un `|`
        const enTuberia = textosJuntoATuberia(programa);
        if (enTuberia.incompleto) opaco = true;
        for (const pasado of enTuberia) agregar(pasado, false);
      }
    }
    // `deno eval '…'`: el código va en el subcomando, con sus opciones delante o detrás
    if (progN === 'deno') {
      // las opciones con su valor aparte (`--ext ts`)
      const saltarOpciones = (k) => {
        while (k < t.length && /^-/.test(String(t[k]))) k += DENO_CON_VALOR.has(String(t[k])) ? 2 : 1;
        return k;
      };
      let i = saltarOpciones(1);
      if (String(t[i]) === 'eval') {
        i = saltarOpciones(i + 1);
        if (t[i] === undefined || NO_LITERAL.test(t[i])) opaco = true;
        else agregar(t[i], false, false, false, true);
      }
    }
    // `trap '<comando>' EXIT`: el shell corre ese texto cuando llega la señal, y EXIT llega al terminar
    if (progN === 'trap') {
      const i = String(t[1]) === '--' ? 2 : 1;
      if (t[i] !== undefined && t[i + 1] !== undefined && !/^-[lp]$/.test(String(t[i]))) {
        // sólo una variable (`trap "$LIMPIAR" EXIT`): no se ve, como lo que entra por una tubería desde un archivo
        if (!soloExpansiones(t[i])) { agregar(t[i], local); agregarSinBarras(t[i]); }
      }
    }
    // la configuración de git que corre un comando en esta máquina: el alias que empieza con `!`
    // (`git -c alias.x='!<comando>' x`), el paginador, el editor, el comando de ssh, los filtros y los programas de diff.
    // Con `-c` vale para ese comando; con `git config <clave> <valor>`, para los que siguen
    if (progN === 'git') {
      const juzgar = (clave, valor) => {
        const texto = comandoDeConfiguracionDeGit(clave, valor);
        if (texto !== null && !soloExpansiones(texto)) { agregar(texto, local); agregarSinBarras(texto); }
      };
      for (let i = 1; i < t.length; i++) {
        const w = String(t[i]);
        const valor = w === '-c' ? t[i + 1] : (w.startsWith('-c') && w.length > 2 && !w.startsWith('--') ? w.slice(2) : null);
        if (valor === null || valor === undefined) continue;
        const k = String(valor).indexOf('=');
        if (k <= 0) continue;
        juzgar(String(valor).slice(0, k), String(valor).slice(k + 1));
        // sin comillas y con barras (`alias.x=\!<comando>\ …`): como lo deja el shell
        if (String(valor).includes('\\')) {
          const d = desescapar(String(valor));
          juzgar(d.slice(0, d.indexOf('=')), d.slice(d.indexOf('=') + 1));
        }
      }
      const iConfig = t.findIndex((x, n) => n > 0 && String(x) === 'config');
      if (iConfig > 0) {
        const resto = [];
        const palabras = t.slice(iConfig + 1).map(String);
        for (let n = 0; n < palabras.length; n++) {
          if (GIT_CONFIG_CON_VALOR.has(palabras[n])) { n++; continue; }
          if (!palabras[n].startsWith('-')) resto.push(palabras[n]);
        }
        if (resto.length >= 2) juzgar(resto[0], resto.slice(1).join(' '));
      }
    }
    // (c2) el comando que este tramo le pasa a otro programa que lo corre: `ssh <host> '<comando>'`, `cmd /c "…"`,
    // `script -c "…"`, `su -c`, `watch '…'`, o un shell más adentro (`docker exec x sh -c '…'`). Va entero en una
    // palabra, y sin esto el freno no lo lee. Se juzga como texto escondido, sin des-escapar la barra: del otro lado
    // puede no haber un shell que se la coma (`servidor\instancia` en Windows). No como comandos de esta máquina: sus
    // escrituras son de otro lado
    for (const pasado of comandosQuePasaAOtroPrograma(t)) {
      if (soloExpansiones(pasado)) opaco = true;
      agregar(pasado, false);
      const e = out.find((y) => y.texto === String(pasado));
      if (e) e.pasado = true;
      agregarSinBarras(pasado);
    }
    return false;
  };

  // La carpeta en que corre cada tramo: la del evento, movida por los `cd`/`pushd` del mismo comando. Un `cd` a algo
  // que no se puede leer (una variable) la deja en null. `local`: los tramos corren en esta máquina (no del otro lado
  // de un ssh): sólo ahí se leen los guiones que corren
  const pathM = require('path');
  const recorrer = (partesX, carpetaInicial, local) => {
    let carpeta = carpetaInicial;
    for (const { texto } of partesX) {
      let t = tokensDeSegmento(texto, tokens, PREFIJOS);
      if (!t.length) continue;
      const prog = basename(t[0]);
      if (CAMBIAN_CARPETA.has(prog)) {
        const destino = t.slice(1).find((x) => !x.startsWith('-'));
        if (prog === 'popd') carpeta = null;
        else if (destino === undefined) carpeta = process.env.HOME || null;
        else if (NO_LITERAL.test(destino) || /[*?[\]{}]/.test(destino)) carpeta = null;
        else {
          const d = guionComoLoLeeBash(desescaparRuta(sinComillas(destino)).replace(/^~(?=\/|$)/, process.env.HOME || '~'));
          carpeta = pathM.isAbsolute(d) ? d : (carpeta === null ? null : pathM.resolve(carpeta, d));
        }
        if (local && carpeta !== null) carpetasVistas.add(carpeta);
        continue;
      }
      // `env -C <carpeta>` corre su programa en esa carpeta: ahí se busca el guion (T-1177)
      const conEnv = programaDeEnvConCarpeta(texto, carpeta);
      if (conEnv) t = conEnv.t;
      const carpetaTramo = conEnv ? conEnv.carpeta : carpeta;
      if (local && carpetaTramo !== null) carpetasVistas.add(carpetaTramo);
      // (b), (c) y (c2): lo que este tramo corre escondido en un argumento
      if (!t.length || extraer(t, local)) continue;
      // lo que corre del otro lado de un ssh o en un contenedor no corre un guion de esta máquina
      if (!local) continue;
      // el shell que corre `xargs`, `parallel` o `find -exec` (`xargs -I{} bash -c '…'`) es de esta máquina: sus guiones
      // se leen
      // (un envoltorio de parallel —`sem`, `env_parallel`, `parset`— se lee como parallel, T-1497)
      const lanzador = esParallel(nombreDePrograma(t[0])) ? 'parallel' : nombreDePrograma(t[0]);
      // `parallel` le da a un shell de esta máquina su comando, también entero en una palabra entre comillas (T-1307): se
      // lee como el texto de un `bash -c`
      if (lanzador === 'parallel') for (const c of comandosDeParallel(sinVariableDeParset(nombreDePrograma(t[0]), t.slice(1).map(String)))) { agregar(c, true); agregarSinBarras(c); }
      if (/^(?:g?xargs|parallel|g?find)$/.test(lanzador)) {
        const desde = /find$/.test(lanzador) ? t.findIndex((w) => /^-(?:exec|execdir|ok|okdir)$/.test(String(w))) : 0;
        const p = desde < 0 ? -1 : t.findIndex((w, n) => n > desde && SHELLS_CON_C.has(nombreDePrograma(w)));
        const v = p > 0 ? comandoDeShell(t, p) : null;
        if (v !== null) aRecorrer.push(String(v));
        else {
          // sin `-c`: el shell o el intérprete que el lanzador corre con su guion de argumento (`xargs bash x.sh`,
          // `find … -exec bash x.sh \;`, `parallel bash x.sh ::: 1`), hasta el fin de lo que corre
          const q = desde < 0 ? -1 : t.findIndex((w, n) => n > desde && CORRE_ARCHIVO.has(nombreDePrograma(w)));
          if (q > 0) {
            const fin = t.findIndex((w, n) => n > q && /^(?:\\?;|\+|:::+|::::)$/.test(String(w)));
            aRecorrer.push(t.slice(q, fin < 0 ? t.length : fin).map((w) => citarParaShell(String(w))).join(' '));
          }
        }
      }
      const progN = nombreDePrograma(t[0]);
      // (d) el CONTENIDO del script que este comando ejecuta (el camino fácil: escribirlo y correrlo)
      // el shell busca por ruta todo programa cuyo nombre lleva una barra (`scripts/x.sh`, `../x.sh`, `/abs/x.sh`) o empieza
      // con `~/`: todos esos corren un archivo, no sólo los que empiezan con `./`
      const porRuta = desescaparRuta(t[0]).includes('/') || /^~\//.test(t[0]);
      if (CORRE_ARCHIVO.has(progN) || porRuta) {
        for (let i = CORRE_ARCHIVO.has(progN) ? 1 : 0; i < t.length; i++) {
          const a = t[i];
          if (!a || a.startsWith('-')) continue;
          if (!/[./]/.test(desescaparRuta(a))) continue;
          const ruta = guionComoLoLeeBash(a.replace(/^~(?=\/)/, process.env.HOME || ''));
          // 🔴 Sólo se mira ADENTRO de un guion RECIÉN FABRICADO: uno en una carpeta temporal, o uno que
          // este mismo comando acaba de escribir. El camino que esto cierra es «escribo un script y lo
          // corro»; mirar adentro de CUALQUIER guion del disco frena el trabajo normal — el día de la
          // instalación, `node scripts/hooks/prod-access-guard.js` (probar el propio hook) se frenaba a
          // sí mismo, porque su código fuente habla del Llavero (2026-09-15, en vivo).
          const esc = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          // contra la carpeta del tramo (la del evento y sus `cd`), no contra la del proceso del freno
          if (carpetaTramo === null && !pathM.isAbsolute(ruta)) break;
          const abs = pathM.resolve(carpetaTramo || '/', ruta);   // un `bash leer.sh` también cuenta
          // Las piezas del propio freno NO son texto escondido: su código fuente habla del Llavero y de
          // los clientes de base porque ESO es lo que vigilan. Leerlas como si fueran un guion ajeno
          // hace que el freno se frene a sí mismo (2026-09-15).
          // `produccion-notice.js` es el reemplazo del aviso que el repo del equipo deja en su ruta de antes del renombre;
          // sale de esta lista cuando se borran los reemplazos.
          // Se reconocen por el nombre Y por dónde viven (la instalación en /opt o el arnés de este mismo freno): un guion
          // recién hecho en otra carpeta con el nombre de una pieza se lee igual que cualquiera.
          const esDelFreno = esPiezaDelFreno(abs);
          const esTemporal = !esDelFreno && (
               /^(?:\/tmp\/|\/private\/tmp\/|\/var\/folders\/|\/private\/var\/folders\/)/.test(abs)
            || (process.env.TMPDIR && abs.startsWith(require('path').resolve(process.env.TMPDIR)))
            || enLaTemporalDeWindows(abs)
            || /\/scratchpad\//.test(abs));
          const loEscribeEsteComando = new RegExp(`>\\s*['"]?${esc}`).test(cmd)
            || new RegExp(`(?:tee|cp|mv|install)\\b[^\\n]*${esc}`).test(cmd);
          // el guion lo corre un shell (`bash x.sh`, `./x.sh`) o un intérprete: el paso del borrado en Azure lo lee como
          // comandos en el primer caso y como código en el segundo
          const porShell = ES_SHELL.has(prog) || prog === 'source' || prog === '.' || (porRuta && !CORRE_ARCHIVO.has(progN));
          if (esDelFreno) break;
          // Un guion que ya vivía en el disco se mira aparte (`crearMirador`) y sólo por lo DECLARADO en el índice de la
          // máquina: con el análisis de siempre, un guion cualquiera que nombra un servidor de prueba frenaría el trabajo normal.
          if (!esTemporal && !loEscribeEsteComando) break;
          try {
            const st = fs.statSync(abs);
            // `shell: false` a propósito: el CONTENIDO se mira por si nombra un servidor o el Llavero,
            // pero sus escrituras son suyas, no de este comando.
            if (st.isFile() && st.size <= MAX_ESCONDIDO) {
              const texto = fs.readFileSync(abs, 'utf8');
              // fuera de la carpeta temporal, lo leído es lo que el archivo tenía ANTES del comando. La carpeta temporal se
              // mira acá más ancha que arriba (sin distinguir mayúsculas, que el disco de la Mac no distingue, y con
              // /var/tmp): un guion temporal que el comando escribe sigue juzgado entero. Se mira también adónde lleva un
              // enlace: uno del repo que apunta a la carpeta temporal lee un archivo temporal
              let real = abs;
              try { real = fs.realpathSync(abs); } catch { /* sin resolver: la ruta tal cual */ }
              const temporalAmplio = esTemporal || [abs, real].some((r) =>
                /^(?:\/private)?\/(?:tmp|var\/tmp|var\/folders)\//i.test(r)
                || (process.env.TMPDIR && r.toLowerCase().startsWith(require('path').resolve(process.env.TMPDIR).toLowerCase()))
                || /\/scratchpad\//i.test(r));
              agregar(texto, false, false, false, !porShell, !temporalAmplio);
              const e = out.find((y) => y.texto === texto);
              if (e && porShell) e.guion = true;
            }
            else if (st.isFile()) opaco = true;
          } catch { /* no existe, o no se puede leer: eso último lo anota `crearMirador`, que lee este mismo archivo */ }
          break;                                   // sólo el primer argumento no-bandera: el script
        }
      }
    }
  };
  recorrer(partes, carpetaDelComando || process.cwd(), true);
  // (c4) el comando que entra por la entrada de un shell (`echo '…' | bash`, `printf '…' | ssh h`, `bash <<< '…'`), el
  // que corre `sudo` y el que arma `env -S`. Lo que entra por una tubería desde otro programa (`cat x | bash`, `curl … |
  // sh`) no se ve y queda como en el comando escrito; sólo una variable entera hacia un shell de esta máquina
  // (`echo "$CMD" | bash`, `bash <<< "$CMD"`) es opaca, como `bash -c "$CMD"`
  const spEntrada = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  // una palabra cruda como la deja el shell, si es una sola y fija; si no, como la lee el lector
  const comoLaDejaElShell = (raw) => {
    try {
      const e = spEntrada.expandWord(raw, { budget: new spEntrada.ExpansionBudget(4) });
      if (e.patterns.length === 1 && !e.unknown && !e.glob) return spEntrada.patternToLiteral(e.patterns[0]);
    } catch { /* lo lee el lector */ }
    return tokens(raw)[0];
  };
  // las palabras sin las redirecciones ni sus destinos (`bash<<<'…'`, `2>/dev/null echo …`)
  const sinRedirecciones = (cr) => {
    const res = [];
    let destino = false;
    for (const x of cr) {
      if (x.type === 'redir') { destino = true; continue; }
      if (destino) { destino = false; continue; }
      res.push(String(tokens(x.raw)[0] || ''));
    }
    return res;
  };
  // lo que escribe un `echo` o un `printf` (`p1`), con las palabras como las deja el shell, sin el programa ni las
  // redirecciones; los escapes (`\x71`, `\161`, `\040`, `\t`) se resuelven: echo de zsh y `echo -e` los resuelven,
  // printf siempre
  const salidaDeEco = (crudas, p1) => {
    const palabrasEcho = [];
    let destinoEcho = false;
    let vistoProg = false;
    for (const x of crudas) {
      if (x.type === 'redir') { destinoEcho = true; continue; }
      if (destinoEcho) { destinoEcho = false; continue; }
      if (!vistoProg) { if (nombreDePrograma(String(tokens(x.raw)[0] || '')) === p1) vistoProg = true; continue; }
      const resuelta = soloExpansiones(x.raw) && expandir ? expandir(x.raw, vars) : null;
      palabrasEcho.push(resuelta !== null && resuelta !== undefined ? resuelta : comoLaDejaElShell(x.raw));
    }
    const args = palabrasEcho.filter((w) => w !== undefined && !/^-[neE]+$/.test(String(w)));
    const resolver = (x) => { try { return spEntrada.decodeAnsiC(String(x)); } catch { return String(x); } };
    return p1 === 'printf' && args.length ? printfOutput(resolver(args[0]), args.slice(1).map(String)) : args.map(resolver).join(' ');
  };
  const entradas = (partesX, local) => {
    for (let k = 0; k < partesX.length; k++) {
      const { texto, sep } = partesX[k];
      for (const pasado of comandoDePrefijo(texto)) agregar(pasado, local);
      let crudas;
      try { crudas = spEntrada.lexWords(texto); } catch { crudas = []; }
      const tk = tokensDeSegmento(texto, tokens, PREFIJOS);
      const tkLex = sinRedirecciones(crudas);
      // el shell lee el último `<<<`
      let iH = -1;
      crudas.forEach((x, n) => { if (x.type === 'redir' && x.op === '<<<') iH = n; });
      const crudo0 = tokens(texto);
      const sudoShell = nombreDePrograma(crudo0[0] || '') === 'sudo' && crudo0.slice(1).some(esOpcionDeShellDeSudo);
      // lo que corre detrás de sudo o env (`sudo -E bash`, `env -i bash`), leído como su propio tramo
      const tkPrefijo = (() => { const c = comandoDePrefijo(texto); return c.length ? tokens(c[0]) : []; })();
      const leeEsteTramo = (tk.length && leeComandosPorLaEntrada(tk)) || (sudoShell && comandoDePrefijo(texto).length === 0)
        || (tkPrefijo.length > 0 && leeComandosPorLaEntrada(tkPrefijo)) || (tkLex.length > 0 && leeComandosPorLaEntrada(tkLex));
      const codigoEsteTramo = (tk.length && interpreteQueLeeLaEntrada(tk)) || (tkPrefijo.length > 0 && interpreteQueLeeLaEntrada(tkPrefijo))
        || (tkLex.length > 0 && interpreteQueLeeLaEntrada(tkLex));
      if (iH >= 0 && crudas[iH + 1] && crudas[iH + 1].type === 'word' && codigoEsteTramo) {
        const v = tokens(crudas[iH + 1].raw)[0];
        if (v !== undefined) for (const pasado of comandosDelCodigo(v)) agregar(pasado, false);
      }
      if (iH >= 0 && crudas[iH + 1] && crudas[iH + 1].type === 'word' && leeEsteTramo) {
        const v = comoLaDejaElShell(crudas[iH + 1].raw);
        const resuelta = soloExpansiones(crudas[iH + 1].raw) && expandir ? expandir(crudas[iH + 1].raw, vars) : null;
        if (resuelta) agregar(resuelta, local && tk.length > 0 && ES_SHELL.has(nombreDePrograma(tk[0])));
        else if (v === undefined || soloExpansiones(crudas[iH + 1].raw)) { if (local) opaco = true; }
        else agregar(v, local && tk.length > 0 && ES_SHELL.has(nombreDePrograma(tk[0])));
      }
      if (sep !== '|' || k + 1 >= partesX.length) continue;
      const siguiente = partesX[k + 1].texto;
      const t2 = tokensDeSegmento(siguiente, tokens, PREFIJOS);
      const crudo2 = tokens(siguiente);
      const sudo2 = nombreDePrograma(crudo2[0] || '') === 'sudo' && crudo2.slice(1).some(esOpcionDeShellDeSudo)
        && comandoDePrefijo(siguiente).length === 0;
      const t2Prefijo = (() => { const c = comandoDePrefijo(siguiente); return c.length ? tokens(c[0]) : []; })();
      const codigo2 = (t2.length && interpreteQueLeeLaEntrada(t2)) || (t2Prefijo.length > 0 && interpreteQueLeeLaEntrada(t2Prefijo));
      let crudas2;
      try { crudas2 = spEntrada.lexWords(siguiente); } catch { crudas2 = []; }
      const t2Lex = sinRedirecciones(crudas2);
      const lee2 = sudo2 || (t2.length && leeComandosPorLaEntrada(t2)) || (t2Prefijo.length > 0 && leeComandosPorLaEntrada(t2Prefijo))
        || (t2Lex.length > 0 && leeComandosPorLaEntrada(t2Lex));
      // `expect` sin programa escrito lee su programa de la entrada (`echo 'spawn …' | expect`)
      const args2 = t2.slice(1).map(String);
      const expect2 = t2.length > 0 && nombreDePrograma(t2[0]) === 'expect'
        && (args2.some((w) => ARCHIVOS_DE_LA_ENTRADA.has(w)) || !args2.some((w) => !w.startsWith('-') || /^-[A-Za-z]*[cf]$/.test(w)));
      // `xargs <cliente>` le agrega al cliente las palabras que recibe: con un echo o un printf delante, se ven
      const iX = t2.findIndex((w) => /^g?xargs$/.test(nombreDePrograma(w)));
      const porXargs = iX >= 0 ? loQueCorreXargs(t2, iX) : null;
      const corridoPorXargs = porXargs ? sinEnvoltorios(porXargs.resto) : [];
      // el cliente también puede salir de una variable que el comando define (`xargs $S …`, T-1845)
      const clienteXargs = (w) => nombreDeClienteEn(w) !== null || (() => {
        const d = clienteDeVariable(w, vars, cmd);
        return !!d && !d.soloProduccion;
      })();
      const xargs2 = Boolean(porXargs && !porXargs.reemplaza && !porXargs.archivo && corridoPorXargs.length
        && clienteXargs(corridoPorXargs[0]));
      if (!lee2 && !codigo2 && !expect2 && !xargs2) continue;
      const p1 = tkLex.length ? nombreDePrograma(tkLex[0]) : (tk.length ? nombreDePrograma(tk[0]) : '');
      const aEstaMaquina = local && (sudo2 || (t2.length > 0 && ES_SHELL.has(nombreDePrograma(t2[0]))));
      // lo que imprime el código de un intérprete (`python3 - <<'EOF' … print('…') … EOF | ssh h`, también `> >(sh)`) le
      // llega a algo que lo corre como comandos: el freno no lee lo que el código imprime, así que no se ve (T-1888). Un
      // shell de esta máquina ya frenaba por la forma sin leer; ssh y la sustitución de salida no
      if (lee2 && (INTERPRETES_DE_LA_ENTRADA.has(p1) || Boolean(INTERPRETES[p1]))) opaco = true;
      if (p1 === 'echo' || p1 === 'printf') {
        const texto1 = salidaDeEco(crudas, p1);
        if (xargs2) {
          agregar(`${porXargs.resto.map(citarParaShell).join(' ')} ${texto1.split('\n').join(' ')}`, false);
        } else if (codigo2) { for (const pasado of comandosDelCodigo(texto1)) agregar(pasado, false); }
        else if (soloExpansiones(texto1)) { if (aEstaMaquina) opaco = true; }
        else if (expect2 && !lee2) {
          const tcl = tclComoShell(texto1);
          agregar(tcl, false);
          const e = out.find((y) => y.texto === tcl);
          if (e) e.pasado = true;
        }
        else agregar(texto1, aEstaMaquina);
      }
    }
  };
  // (c5) una sustitución de proceso. La de entrada que un shell o un intérprete corre como su guion (`bash <(echo '…')`,
  // `source <(…)`, `sudo bash <(…)`, la de zsh `bash =(…)`) o que le llega por `<` a algo que lee comandos de la entrada
  // (`bash < <(…)`, `ssh h < <(…)`), y la de salida que recibe lo que escribe el tramo (`echo '…' > >(bash)`): se lee
  // como la tubería que hace lo mismo (`echo '…' | bash`), cada tramo de adentro por separado
  const porSustitucionDeProceso = (texto, local) => {
    let segs;
    try { segs = spEntrada.lex(String(texto), { keepSubst: true }); } catch { return; }
    const sustitucionEn = (raw, signos) => (signos.includes(raw.slice(0, 2)) && raw.endsWith(')') ? raw.slice(2, -1) : null);
    for (const { texto: seg } of segs) {
      if (!/[<>=]\(/.test(seg)) continue;
      let palabras;
      try { palabras = spEntrada.lexWords(seg); } catch { continue; }
      // las palabras del tramo sin las redirecciones ni sus destinos
      const sinRedir = [];
      for (let n = 0; n < palabras.length; n++) {
        if (palabras[n].type === 'redir') { n++; continue; }
        sinRedir.push(palabras[n].raw);
      }
      const resto = sinRedir.join(' ');
      for (let n = 0; n < palabras.length; n++) {
        const x = palabras[n];
        if (x.type !== 'redir' || !palabras[n + 1]) continue;
        const destino = palabras[n + 1].raw;
        const entra = x.op === '<' ? sustitucionEn(destino, ['<(']) : null;
        const sale = /^>/.test(x.op || '') ? sustitucionEn(destino, ['>(']) : null;
        if (entra !== null) for (const { texto: t1 } of spEntrada.segmentos(entra)) entradas([{ texto: t1, sep: '|' }, { texto: resto, sep: '' }], local);
        if (sale !== null) entradas([{ texto: resto, sep: '|' }, { texto: sale, sep: '' }], local);
      }
      // la sustitución como guion: el programa, detrás de sudo, env y compañía, y su primer argumento que no es opción
      let prog = null;
      let envoltorio = false;
      let saltar = false;
      let guion = null;
      for (let n = 0; n < palabras.length; n++) {
        const x = palabras[n];
        if (x.type === 'redir') { n++; continue; }
        const leida = String(tokens(x.raw)[0] || '');
        if (prog === null) {
          if (ASIGNACION.test(leida) || (envoltorio && leida.startsWith('-'))) continue;
          const p = nombreDePrograma(leida);
          if (ENVOLTORIOS_DE_GUION.has(p)) { envoltorio = true; continue; }
          prog = p;
          continue;
        }
        if (saltar) { saltar = false; continue; }
        const sustitucion = sustitucionEn(x.raw, ['<(', '=(']);
        if (sustitucion !== null) { guion = sustitucion; break; }
        // con `-c` (o `-e`) el programa va en línea, y la sustitución es un argumento suyo
        const enLinea = SHELLS_CON_C.has(prog) ? /^-[A-Za-z]*c/.test(leida) : /^-[A-Za-z]*[ce]$/.test(leida);
        if (enLinea || !/^[-+]/.test(leida)) break;
        if (/^[-+][oO]$/.test(leida)) saltar = true;
      }
      if (!guion || prog === null) continue;
      const esShell = SHELLS_CON_C.has(prog) || prog === 'source' || prog === '.';
      if (!esShell && !INTERPRETES_DE_LA_ENTRADA.has(prog)) continue;
      for (const { texto: t1 } of spEntrada.segmentos(guion)) entradas([{ texto: t1, sep: '|' }, { texto: esShell ? 'bash' : prog, sep: '' }], local);
    }
  };
  // (d2) lo escrito en un archivo que este mismo comando corre (`echo '…' > x.sh && bash x.sh`, `cat > r.py <<'EOF' …
  // EOF` y `python3 r.py`): cuando el freno mira, el guion todavía no existe o tiene lo de antes, así que la regla (d) no
  // ve lo que va a correr. Lo lee el lector común (`leerComando` de shell-parse.js, U1c): qué escribe el comando (la
  // salida de un echo o un printf, sueltos o en un grupo redirigido; lo que un `<<<` o un heredoc le da a cat o a tee),
  // qué corre (un shell o un intérprete con su guion, el archivo por su ruta, lo que le llega por `<` o por `cat x |`,
  // los lanzadores), y lo escrito que corre después, siguiendo un `mv`, un `cp`, un `install` o un `ln` del medio, otro
  // nivel (`bash -c 'bash x'`, `eval "$(cat x)"`, `xargs`) y la misma carpeta como `/tmp` y `/private/tmp`, sin
  // mayúsculas. Lo escrito son comandos de este comando si lo corre un shell, y código si lo corre un intérprete. Lo
  // corrido que no se sabe cuál archivo es (`bash "$F"`) puede ser cualquiera de lo escrito antes: se juzga igual (la
  // duda frena). Lo escrito que no se sabe (una variable entera, la salida de curl) hacia un shell de esta máquina es
  // opaco, como `bash -c "$CMD"`. Un destino que no se sabe no se empareja con un guion de nombre legible: `echo … >
  // "$NOTAS" && node scripts/x.js` no corre las notas. Lo escrito que nada corre queda como texto, igual que antes
  const loEscritoQueSeCorre = (textoX, local) => {
    let lectura;
    try {
      lectura = spEntrada.leerComando(String(textoX), { cwd: carpetaDelComando || process.cwd(), home: process.env.HOME || require('os').homedir(), env: {} });
    } catch { if (local) opaco = true; return; }
    for (const x of lectura.escritoYCorrido) {
      // una edición en el lugar (`sed -i`, `perl -i`) cambia un archivo que no escribió este comando: no es lo escrito
      if (/ -i$/.test(String(x.escritura.como || ''))) continue;
      const texto = x.escritura.texto;
      const porShell = !!x.corrido.porShell;
      // lo corre un intérprete que se sabe cuál es (`python3 /tmp/l.py`), no por la extensión: `pwsh /tmp/a.py` corre un
      // guion de PowerShell. Uno que no se sabe cuál es (`pwsh "$X"`) se mira como siempre
      const claro = !porShell && !x.dudoso && CODIGO_SIN_CONSOLA.test(String(x.corrido.interprete || ''));
      if (typeof texto === 'string' && !soloExpansiones(texto)) {
        agregar(texto, local && porShell, false, false, !porShell, false, claro);
        continue;
      }
      // un cruce dudoso (lo corrido no se sabe cuál es) lee lo que se sabe, pero no vuelve opaco al comando
      if (local && porShell && !x.dudoso) opaco = true;
      // con una palabra que no se sabe, el texto aproximado del lector se lee igual: lo que sí se sabe puede nombrar
      // el servidor
      const aprox = x.escritura.aprox;
      if (typeof aprox === 'string' && !soloExpansiones(aprox)) agregar(aprox, local && porShell, false, false, !porShell);
    }
  };
  // las rutas que el comando corre por un shell, como las lee el lector común; `/private/tmp` es `/tmp` (T-1888)
  let rutasPorShell = null;
  // sin mayúsculas: en macOS y en Windows `/tmp/C.SH` es `/tmp/c.sh` (en Linux, emparejar de más sólo frena de más)
  // En Windows, con barras `/` y sin la letra de la unidad: `D:\private\tmp\c.sh` y `/tmp/c.sh` se emparejan (de más, sólo
  // frena de más)
  const sinPrivada = (r) => pathM.normalize(String(r)).replace(/\\/g, '/').replace(/^[a-z]:(?=\/)/i, '')
    .replace(/^\/private\/(tmp|var)\//, '/$1/').toLowerCase();
  // 'exacto': el comando corre esa ruta por un shell; 'dudoso': no se sabe (la ruta escrita no es un texto y algo corre
  // un guion por un shell, o lo corrido no tiene ruta legible: `bash "$f"`); null: nada la corre
  let corridoSinRuta = false;
  const corridoPorShell = (ruta) => {
    if (rutasPorShell === null) {
      rutasPorShell = new Set();
      try {
        const l = spEntrada.leerComando(String(cmd), { cwd: carpetaDelComando || process.cwd(), home: process.env.HOME || require('os').homedir(), env: {} });
        for (const c of l.corridos || []) {
          if (!c.porShell) continue;
          if (c.ruta) rutasPorShell.add(sinPrivada(c.ruta));
          else corridoSinRuta = true;
        }
      } catch { opaco = true; }
    }
    if (ruta === null || ruta === undefined) return rutasPorShell.size || corridoSinRuta ? 'dudoso' : null;
    const abs = pathM.isAbsolute(String(ruta)) ? String(ruta) : pathM.resolve(carpetaDelComando || process.cwd(), String(ruta));
    if (rutasPorShell.has(sinPrivada(abs))) return 'exacto';
    return corridoSinRuta ? 'dudoso' : null;
  };
  entradas(partes, true);
  loEscritoQueSeCorre(cmd, true);
  porSustitucionDeProceso(cmd, true);
  porAlias(partes, true);
  // (c3) lo escondido adentro de lo escondido: `bash -c "bash -c '…'"`, `ssh <host> "bash -c '…'"`, `eval "ssh …"`,
  // un heredoc a un shell con un `bash -c` adentro. Sin esto, el segundo nivel pasa sin leerse. La lista
  // crece mientras se recorre; con más de MAX_ANIDADOS textos, lo que queda es opaco
  const { segmentos: segmentosEscondidos } = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  // los guiones que corre un texto de esta máquina, buscados en cada carpeta por la que pasa el comando
  // (las últimas primero). Con más que el tope queda opaco, pero sólo si el texto corre un guion por una ruta relativa:
  // uno que no corre ningún guion, o que lo nombra entero, no depende de la carpeta
  const recorrerEnLasCarpetas = (partesX) => {
    const carpetas = [...carpetasVistas].reverse();
    if (carpetas.length > MAX_CARPETAS_VISTAS && correGuionRelativo(partesX)) opaco = true;
    for (const c of carpetas.slice(0, MAX_CARPETAS_VISTAS)) recorrer(partesX, c, true);
  };
  // los cuerpos de heredoc que un texto de esta máquina le da a un shell (`bash -c 'bash <<EOF … EOF'`): el lector de
  // tramos los saca, así que sus guiones se buscan aparte
  const cuerposAUnShell = (texto) => {
    for (const h of heredocs(String(texto))) {
      const linea = String(texto).slice(String(texto).lastIndexOf('\n', h.indice) + 1, h.indice);
      const tl = tokensDeSegmento(linea.split(/[;&|]/).pop() || '', tokens, PREFIJOS);
      if (h.cuerpo && tl.length && ES_SHELL.has(nombreDePrograma(tl[0]))) aRecorrer.push(h.cuerpo);
    }
  };
  const correGuionRelativo = (partesX) => partesX.some(({ texto }) => {
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    if (!t.length) return false;
    const progN = nombreDePrograma(t[0]);
    const porRuta = desescaparRuta(t[0]).includes('/') || /^~\//.test(t[0]);
    const g = CORRE_ARCHIVO.has(progN) ? t.slice(1).find((a) => a && !a.startsWith('-')) : (porRuta ? t[0] : undefined);
    // como en la regla (d): un guion lleva un punto o una barra (el texto de `-c` no es un guion)
    return g !== undefined && /[./]/.test(desescaparRuta(g)) && !t.slice(1).some((a) => /^-[A-Za-z]*[ce]$/.test(a)) && !pathM.isAbsolute(guionComoLoLeeBash(desescaparRuta(g))) && !/^~\//.test(g);
  });
  for (let k = 0, kR = 0, mirados = 0; k < out.length || kR < aRecorrer.length; k++) {
    // lo que sólo se recorre, entre un texto escondido y el siguiente: lo de adentro puede sumar otros
    if (k >= out.length) {
      k--;
      if (++mirados > MAX_ANIDADOS) { opaco = true; break; }
      const y = aRecorrer[kR++];
      cuerposAUnShell(y);
      recorrerEnLasCarpetas(segmentosEscondidos(y));
      continue;
    }
    const x = out[k];
    if (x.contenido) continue;
    // el código de un intérprete (python, node, perl, osascript) no son comandos, pero lo que le pasa al shell sí. Un
    // texto que además corre un shell se sigue leyendo como shell: las dos marcas, no la última. Con `bash /tmp/a.sh;
    // python3 $X`, el archivo que no se sabe se cruza con `a.sh` y lo marcaba también como código, y la consulta que
    // `a.sh` corre dejaba de verse (T-1757)
    if (x.codigo || x.osascript) {
      const delCodigo = comandosDelCodigo(x.texto);
      if (delCodigo.incompleto) opaco = true;
      for (const pasado of delCodigo) { agregar(pasado, false); const e = out.find((y) => y.texto === pasado); if (e) e.pasado = true; }
      // el guion que el código escribe y el comando corre después por un shell (`open('/tmp/c.sh', 'w').write('…')` y
      // `bash /tmp/c.sh`): lo escrito son comandos de esta máquina. Lo escrito que no se ve, opaco (T-1888)
      const escrituras = escriturasDelCodigo(x.texto);
      if (escrituras.incompleto) opaco = true;
      for (const { ruta, texto } of escrituras) {
        const corrido = corridoPorShell(ruta);
        if (!corrido) continue;
        if (corrido === 'dudoso') { opaco = true; continue; }
        if (typeof texto === 'string' && !soloExpansiones(texto)) agregar(texto, true);
        else opaco = true;
      }
      if (!(x.shell || x.ps || x.pasado)) continue;
    }
    if (!(x.shell || x.ps || x.pasado)) continue;
    if (++mirados > MAX_ANIDADOS) { opaco = true; break; }
    const partesEscondidas = segmentosEscondidos(x.texto);
    // leyendo los guiones que corre si corre en esta máquina, en cada carpeta por la que pasa el comando (T-1177)
    if (x.shell) { cuerposAUnShell(x.texto); recorrerEnLasCarpetas(partesEscondidas); }
    else recorrer(partesEscondidas, null, false);
    entradas(partesEscondidas, x.shell);
    loEscritoQueSeCorre(x.texto, x.shell);
    porSustitucionDeProceso(x.texto, x.shell);
    porAlias(partesEscondidas, x.shell);
  }
  // (e) lo que el comando corre y ya vivía en el disco: guiones, `npm run`, `make`; también desde `bash -c`, `eval` o un
  // heredoc que alimenta un shell
  const mirador = crearMirador();
  const carpetas = mirador.texto(cmd, [carpetaDelComando || process.cwd()], true);
  for (const x of out) if (x.shell) mirador.texto(x.texto, carpetas, true);
  mirador.deWindows();
  out.opaco = opaco;
  out.guardados = mirador.guardados;
  out.noMirados = mirador.noMirados;
  return out;
}

// ── los guiones guardados ─────────────────────────────────────────────────────────────────────
// Lo que un comando corre y ya vivía en el disco se lee y se juzga sólo por lo DECLARADO. El análisis es de texto: lo que
// no se alcanza a leer deja pasar y queda anotado («no-mirado»), nunca frena trabajo normal.
const TOPE_GUARDADOS = 24;                  // archivos distintos por comando: a 64 KB cada uno entran holgados en el reloj
const ASIGNACION = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/;
const CODIGO_COMPILADO = new Set(['7f454c46', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe']);
const VERBOS_RUN = new Set(['run', 'run-script', 'rum', 'urn']);
const VERBOS_INSTALA = new Set(['install', 'i', 'ci', 'clean-install', 'add']);
const SCRIPTS_DE_INSTALAR = ['preinstall', 'install', 'postinstall', 'preprepare', 'prepare', 'postprepare'];
const OTRO_PAQUETE = /^(?:-w|--workspace|-F|--filter)$/;
const OTRO_PAQUETE_SOLO = /^(?:--workspace=.*|--filter=.*|--workspaces|-ws|-r|--recursive)$/;
const MAKE_CON_VALOR = /^(?:-[IoW]|--(?:include-dir|old-file|new-file|assume-old|assume-new|what-if))$/;
const MAKE_CON_NUMERO = /^(?:-[jl]|--(?:jobs|load-average|max-load))$/;
const MAKE_LARGA_CONOCIDA = /^--(?:include-dir|old-file|new-file|assume-old|assume-new|what-if|jobs|load-average|max-load|debug|output-sync)=/;
const MAKE_NO_EJECUTA = /^(?:-[a-zA-Z]*n[a-zA-Z]*|--just-print|--dry-run|--recon)$/;
const MAX_SHELL_DE_MAKE = 16;               // `$(shell …)` fuera de las recetas que se miran por Makefile
// `$(shell …)`, `$(call shell,…)`, o una función cuyo nombre sale de una variable (`$($(S) …)`), que puede ser la misma
const TIENE_SHELL = /\$[({](?:shell\s|call\s+shell\b|call\s+\$[({]|[^\s(){}]*\$[({])/;
const NOMBRE_CALCULADO = /\$[({](?:call\s+)?[^\s(){}]*\$[({]/;
const MAX_INCLUDES_DE_MAKE = 256;           // nombres distintos de `include` que se miran por Makefile

/** El nombre con que se reconoce un programa: sin ruta ni `.exe`, y sin la versión de `python3.12` o `node22`. */
const nombreDePrograma = (tok) => basename(sinComillas(tok)).toLowerCase().replace(/\.exe$/, '')
  .replace(/^python[\d.]*$/, 'python3').replace(/^(ruby|perl|php|node)[\d.]+$/, '$1').replace(/^(lua|luajit)-?[\d.]+$/, '$1');
/** El nombre del programa como lo busca Windows: también con su ruta de barras invertidas (`"C:\…\bash.exe"`). */
const programaEnWindows = (tok) => nombreDePrograma(desescaparRuta(sinComillas(tok)));

/**
 * Las palabras desde el programa de verdad: saltea asignaciones y envoltorios (`/usr/bin/env`, `caffeinate -i`, `xargs`).
 * `nombre` lee el nombre de cada palabra: por omisión, el de la ruta tal cual.
 */
function sinEnvoltorios(palabras, nombre = basename) {
  let t = palabras.slice();
  for (let vuelta = 0; vuelta < 8 && t.length; vuelta++) {
    while (t.length && ASIGNACION.test(t[0])) t.shift();
    if (!t.length) break;
    const b = nombre(t[0]);
    let i = 1;
    if (b === 'xargs' || b === 'gxargs') {
      while (i < t.length && /^-/.test(t[i])) i += XARGS_CON_ARGUMENTO.test(t[i]) ? 2 : 1;
      t = t.slice(i); continue;
    }
    if (!Object.prototype.hasOwnProperty.call(PREFIJOS_DE_PROGRAMA, b)) break;
    const conArg = PREFIJOS_DE_PROGRAMA[b];
    while (i < t.length) {
      const a = t[i];
      if (a === '--') { i++; break; }
      if (b === 'env' && ASIGNACION.test(a)) { i++; continue; }
      if (!/^-./.test(a)) break;
      i += conArg && conArg.test(a) ? 2 : 1;
    }
    if ((b === 'timeout' || b === 'gtimeout') && i < t.length) i++;  // la duración
    t = t.slice(i);
  }
  return t;
}

/**
 * Una ruta como la lee el bash de Git para Windows, que monta `/tmp` sobre la temporal del usuario (Node la lee como
 * `C:\tmp`). Los `..` se resuelven antes: `/tmp/../etc/x` es el `/etc/x` de ese bash, no una carpeta al lado de la
 * temporal. `//x` es una carpeta de la red y queda igual. Ese montaje no distingue mayúsculas. Fuera de Windows no
 * cambia nada.
 */
function comoLaLeeBash(ruta) {
  if (process.platform !== 'win32' || !/^\/(?!\/)/.test(ruta)) return ruta;
  const limpia = require('path').posix.normalize(ruta);
  return /^\/tmp(?:\/|$)/i.test(limpia) ? require('os').tmpdir() + limpia.slice('/tmp'.length) : limpia;
}

/**
 * La ruta de un guion que corre, o de su carpeta, leída por ese bash: también `/c/x`, que es `C:/x`. Sin esto el freno
 * no encontraba en Windows el guion recién escrito en `/tmp`, y lo daba por inexistente.
 */
function guionComoLoLeeBash(ruta) {
  const r = comoLaLeeBash(ruta);
  return process.platform === 'win32' ? r.replace(/^\/([A-Za-z])(?:\/|$)/, '$1:/') : r;
}

/** ¿Está en la temporal de Windows? También por la ruta real: TEMP puede venir con el nombre corto (`RUNNER~1`). */
/**
 * ¿El guion es recién hecho? Lo es uno de una carpeta temporal (la del sistema, la de TMPDIR, la de Windows o un
 * scratchpad, también por adónde lleva un enlace) que no está adentro de un repo de git: el freno no lo da por un guion
 * del repo, que ya estaba en el disco. Un repo armado a mano en la carpeta temporal es un límite conocido.
 */
function guionRecienHecho(abs) {
  const path = require('path');
  const fs = require('fs');
  let real = abs;
  try { real = fs.realpathSync(abs); } catch { /* sin resolver: la ruta tal cual */ }
  const tmp = process.env.TMPDIR ? path.resolve(process.env.TMPDIR).toLowerCase() : null;
  const temporal = [abs, real].some((r) => /^(?:\/private)?\/(?:tmp|var\/tmp|var\/folders)\//i.test(r)
    || (tmp !== null && r.toLowerCase().startsWith(tmp)) || enLaTemporalDeWindows(r) || /\/scratchpad\//i.test(r));
  if (!temporal) return false;
  for (let d = path.dirname(real); d !== path.dirname(d); d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return false;
  }
  return true;
}

function enLaTemporalDeWindows(abs) {
  if (process.platform !== 'win32') return false;
  const path = require('path');
  const formas = (p) => { try { return [p, require('fs').realpathSync.native(p)]; } catch { return [p]; } };
  const temporales = formas(path.resolve(require('os').tmpdir())).map((p) => p.toLowerCase() + path.sep);
  return formas(abs).some((p) => temporales.some((raiz) => p.toLowerCase().startsWith(raiz)));
}

// los lanzadores que pueden ir delante de `env` y corren su comando en esta máquina, con las letras de sus opciones que
// llevan un valor aparte
const ENVOLTORIOS_DE_ENV = Object.assign(Object.create(null), {
  sudo: 'ugCDhprtUT', doas: 'uC', time: 'fo', nohup: '', nice: 'n', command: '', exec: 'a', builtin: '', caffeinate: 'tw',
});
/**
 * `env -C <carpeta> <programa> …` (también `-C<carpeta>`, `--chdir=<carpeta>` y `--chdir <carpeta>`, con otras opciones y
 * asignaciones alrededor): `{ carpeta, t }`, con la carpeta resuelta contra la del tramo (null si no se puede leer) y las
 * palabras desde el programa. Sin `-C`, null.
 */
function programaDeEnvConCarpeta(texto, carpeta) {
  const path = require('path');
  const sp = require(path.join(__dirname, '..', 'lib', 'shell-parse.js'));
  const w = sp.tokens(String(texto)).map(String);
  let i = 0;
  // delante de env: asignaciones y los lanzadores que corren su comando acá (`sudo -u x`, `time`, `nice -n 5`)
  for (;;) {
    while (i < w.length && ASIGNACION.test(w[i])) i++;
    const p = nombreDePrograma(w[i] || '');
    const conValor = ENVOLTORIOS_DE_ENV[p];
    if (conValor === undefined) break;
    for (i++; i < w.length && w[i].startsWith('-'); i++) {
      if (w[i] === '--') { i++; break; }
      if (/^-[A-Za-z]$/.test(w[i]) && conValor.includes(w[i][1])) i++;
    }
  }
  if (nombreDePrograma(w[i] || '') !== 'env') return null;
  let dir = null;
  let dividido = null;
  for (i++; i < w.length; i++) {
    const a = w[i];
    if (a === '--') { i++; break; }
    // las opciones largas con valor, también abreviadas mientras no sean ambiguas (`--chd=…`, como las acepta GNU env)
    const larga = /^--([\w-]+)(?:=([\s\S]*))?$/.exec(a);
    const nombre = larga ? ['chdir', 'unset', 'split-string', 'argv0'].filter((o) => o.startsWith(larga[1])) : [];
    if (nombre.length === 1 && !'ignore-environment'.startsWith(larga[1]) && !'null'.startsWith(larga[1])) {
      const v = larga[2] !== undefined ? larga[2] : w[++i];
      if (nombre[0] === 'chdir') dir = v === undefined ? null : v;
      if (nombre[0] === 'split-string') dividido = v === undefined ? null : v;
      continue;
    }
    if (a.startsWith('--')) continue;
    if (a.startsWith('-') && a.length > 1) {
      // letras juntas (`-iC <carpeta>`): la primera que lleva valor se lo come, pegado o en la palabra siguiente
      for (let k = 1; k < a.length; k++) {
        if (!'CuSPaLU'.includes(a[k])) continue;
        const v = k + 1 < a.length ? a.slice(k + 1) : w[++i];
        if (a[k] === 'C') dir = v === undefined ? null : v;
        if (a[k] === 'S') dividido = v === undefined ? null : v;
        break;
      }
      continue;
    }
    if (!ASIGNACION.test(a)) break;
  }
  if (dir === null) return null;
  // `-S '<comando>'`: env parte ese texto en palabras y lo corre con lo que sigue
  const t = dividido !== null ? [...sp.tokens(dividido).map(String), ...w.slice(i)] : w.slice(i);
  if (NO_LITERAL.test(dir) || /[*?[\]{}]/.test(dir)) return { carpeta: null, t };
  const d = desescapar(sinComillas(dir)).replace(/^~(?=\/|$)/, process.env.HOME || '~');
  return { carpeta: path.isAbsolute(d) ? d : (carpeta === null ? null : path.resolve(carpeta, d)), t };
}

/** Las carpetas en que puede correr lo que sigue a un `cd`: el `cd` pudo fallar o vivir en una subshell, así que se suma. */
function carpetasTrasCd(carpetas, prog, t) {
  const path = require('path');
  const out = [...carpetas];
  const destino = t.slice(1).find((x) => x === '-' || !x.startsWith('-'));
  if (prog === 'popd' || destino === '-') out.push(null);
  else if (destino === undefined) out.push(process.env.HOME || null);
  else if (NO_LITERAL.test(destino) || /[*?[\]{}]/.test(destino)) out.push(null);
  else {
    const d = guionComoLoLeeBash(desescaparRuta(sinComillas(destino)).replace(/^~(?=\/|$)/, process.env.HOME || '~'));
    if (path.isAbsolute(d)) out.push(d);
    else for (const c of carpetas) if (c !== null) out.push(path.resolve(c, d));
  }
  return [...new Set(out)].slice(0, 12);
}

/**
 * Los archivos que corren estas palabras (`node scripts/x.js`, `bash y.sh`, `scripts/z.sh`). Una palabra que sigue a una
 * bandera puede ser su valor, así que no cierra la búsqueda; la primera que no sigue a una bandera es el guion. `nombre` lee
 * el nombre del programa.
 */
function archivosDePalabras(t, nombre = nombreDePrograma) {
  const prog = nombre(t[0]);
  if (!CORRE_ARCHIVO.has(prog) && prog !== 'bun') return desescaparRuta(t[0]).includes('/') || /^~\//.test(t[0]) ? [{ ruta: t[0], prog: 'ruta' }] : [];
  const conTexto = INTERPRETES[prog] || [];
  const out = [];
  const esShell = ES_SHELL.has(prog) || prog === 'source' || prog === '.';
  let trasBandera = false;
  for (let i = 1; i < t.length; i++) {
    let a = t[i];
    if (conTexto.includes(a)) { i++; trasBandera = false; continue; }   // el programa va en línea: lo mira el análisis de siempre
    if (prog === 'python3' && a === '-m' && t[i + 1] !== undefined) { out.push({ ruta: t[i + 1].replace(/\./g, '/'), prog: 'python-m' }); break; }
    if (a === '<' || a === '--') continue;
    if (/^\d*>{1,2}&?$/.test(a)) { i++; continue; }
    if (/^\d*[<>]/.test(a)) { const m = /^<([^<(].*)$/.exec(a); if (!m) continue; a = m[1]; }
    if (a.startsWith('-')) { trasBandera = true; continue; }
    if (out.length === 0 || /[./]/.test(a)) out.push({ ruta: a, prog, porShell: esShell && out.length === 0 });
    if (!trasBandera) break;
    trasBandera = false;
  }
  return out;
}

/** ¿El archivo es una pieza del propio freno? Su código habla del Llavero porque eso es lo que vigila. */
function esPiezaDelFreno(abs) {
  const path = require('path');
  return /(?:tycon-prod-sql|prod-access-guard\.js|node-shim\.sh|production-index\.js|production-notice\.js|produccion-notice\.js)$/.test(abs)
    && (abs.startsWith('/opt/tycon/') || abs.startsWith(path.resolve(__dirname, '..', '..') + path.sep));
}

/** Las rutas que prueba el intérprete para lo que le pasaron: node completa la extensión y entra a carpetas, python también. */
function comoLoResuelve(base, prog) {
  const path = require('path');
  if (prog === 'python-m') return [`${base}.py`, path.join(base, '__main__.py')];
  if (prog === 'python3') return [base, path.join(base, '__main__.py')];
  if (prog !== 'node' && prog !== 'bun') return [base];
  const out = [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`];
  try {
    // por `leerGuardado`: sólo un archivo común y hasta el tope (un FIFO con ese nombre colgaría al freno)
    const main = JSON.parse(leerGuardado(path.join(base, 'package.json')).texto || '{}').main;
    if (typeof main === 'string') out.push(path.resolve(base, main));
  } catch { /* un package.json roto: queda el index */ }
  out.push(path.join(base, 'index.js'));
  return out;
}

/** ¿Lo corre un shell? Un archivo corrido por su ruta lo decide su primera línea; sin `#!` lo corre el shell. */
function loCorreUnShell(texto) {
  const m = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(texto);
  if (!m) return true;
  const p = basename(m[1]);
  return ES_SHELL.has(p === 'env' && m[2] ? basename(m[2]) : p);
}

/** Un programa compilado no es un guion: lo dice su número mágico, o un NUL en la primera línea (la regla de bash). */
function esCompilado(buf) {
  if (CODIGO_COMPILADO.has(buf.subarray(0, 4).toString('hex'))) return true;
  const fin = buf.indexOf(10);
  return buf.subarray(0, fin < 0 ? 4096 : Math.min(fin, 4096)).includes(0);
}

/** Lee un guion que ya vivía en el disco; lo que no se puede leer va a `noMirados`, nunca frena. */
function leerGuardado(ruta, carpeta) {
  const fs = require('fs'); const path = require('path');
  const abs = path.resolve(carpeta || carpetaDelComando || process.cwd(), guionComoLoLeeBash(ruta.replace(/^~(?=\/)/, process.env.HOME || '')));
  let st;
  try { st = fs.statSync(abs); } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return {};   // no existe: no corre nada
    return { noMirado: { ruta: abs, motivo: motivoIlegible(e) } };
  }
  if (!st.isFile()) return {};
  try {
    if (st.size > MAX_ESCONDIDO) {
      const fd = fs.openSync(abs, 'r'); const cab = Buffer.alloc(4096);
      try { fs.readSync(fd, cab, 0, 4096, 0); } finally { fs.closeSync(fd); }
      return esCompilado(cab) ? {} : { noMirado: { ruta: abs, motivo: `más grande que el tope de lectura (${MAX_ESCONDIDO / 1024} KB)` } };
    }
    const buf = fs.readFileSync(abs);
    return esCompilado(buf) ? {} : { ruta: abs, texto: buf.toString('utf8') };
  } catch (e) {
    return { noMirado: { ruta: abs, motivo: motivoIlegible(e) } };
  }
}
// Windows niega la lectura con EPERM, no con EACCES: los dos son «sin permiso de lectura»
const motivoIlegible = (e) => (e && (e.code === 'EACCES' || e.code === 'EPERM') ? 'sin permiso de lectura' : `ilegible (${(e && e.code) || e})`);

/**
 * Junta lo que corre un texto de shell y ya vivía en el disco: los archivos, y el texto de `npm run` o de `make` con los
 * archivos que ése corre (un nivel). → `{ texto(s, carpetas, conGestor) → carpetas, guardados, noMirados }`.
 */
function crearMirador() {
  const path = require('path');
  const { segmentos, tokens, PREFIJOS, substitutions } = require(path.join(__dirname, '..', 'lib', 'shell-parse.js'));
  const guardados = []; const noMirados = []; const leidos = new Map();
  let corto = false;
  const anotar = (ruta, motivo) => { if (!noMirados.some((n) => n.ruta === ruta && n.motivo === motivo)) noMirados.push({ ruta, motivo }); };
  // la mitad del reloj: lo que queda es para juzgar lo leído y consultar el índice
  const sinLugar = () => {
    if (!corto && (leidos.size >= TOPE_GUARDADOS || Date.now() - t0 > RELOJ_MS / 2)) {
      corto = true; anotar('(este comando)', `corre más guiones de los que alcanzo a leer (miré ${leidos.size})`);
    }
    return corto;
  };
  const palabras = (s) => sinEnvoltorios(tokensDeSegmento(s, tokens, PREFIJOS));
  const palabrasEnWindows = (s) => sinEnvoltorios(tokensDeSegmento(s, tokens, PREFIJOS), programaEnWindows);
  const porWindows = [];

  function archivo({ ruta, prog, porShell }, carpetas) {
    const r = guionComoLoLeeBash(desescaparRuta(ruta).replace(/^~(?=\/|$)/, process.env.HOME || '~').replace(/^\$(?:PWD|\{PWD\}|\(pwd\))(?=\/)/, '.'));
    if (NO_LITERAL.test(r) || /[*?[\]{}]/.test(r)) { anotar(r, 'la ruta lleva una variable o un comodín'); return; }
    const absoluta = path.isAbsolute(r);
    let hallado = false;
    for (const base of absoluta ? [r] : carpetas.filter((c) => c !== null).map((c) => path.resolve(c, r))) {
      for (const candidato of comoLoResuelve(base, prog)) {
        if (esPiezaDelFreno(candidato)) { hallado = true; break; }
        const previo = leidos.get(candidato);
        if (previo) { previo.shell = previo.shell || Boolean(porShell); previo.osascript = previo.osascript || prog === 'osascript'; hallado = true; break; }
        if (sinLugar()) return;
        const l = leerGuardado(candidato);
        if (l.noMirado) { anotar(l.noMirado.ruta, l.noMirado.motivo); hallado = true; break; }
        if (l.texto === undefined) continue;
        const entrada = { ruta: l.ruta, texto: l.texto, shell: prog === 'ruta' ? loCorreUnShell(l.texto) : Boolean(porShell), osascript: prog === 'osascript' };
        leidos.set(candidato, entrada); guardados.push(entrada); hallado = true;
        break;
      }
    }
    if (!hallado && !absoluta && carpetas.includes(null)) anotar(r, 'la carpeta del comando no se puede saber (un cd que no se puede leer)');
  }

  function texto(s, carpetasIniciales, conGestor, prof = 0) {
    let carpetas = carpetasIniciales;
    let partes;
    try { partes = segmentos(s); } catch { anotar('(texto del comando)', 'no se pudo partir en comandos'); return carpetas; }
    partes.forEach((p, i) => {
      const t = palabras(p.texto);
      if (t.length) {
        const b = basename(t[0]);
        if (CAMBIAN_CARPETA.has(b)) { carpetas = carpetasTrasCd(carpetas, b, t); return; }
        const prog = nombreDePrograma(t[0]);
        for (const a of archivosDePalabras(t)) archivo(a, carpetas);
        // también con el programa leído como lo busca Windows (`nohup.exe`, `"C:\…\bash.exe"`): eso se lee al final, con
        // `deWindows`, y no le quita lugar a la lectura de siempre
        porWindows.push({ s: p.texto, t, carpetas });
        // `cat x | bash`, y `bash <(cat x)` o `eval "$(cat x)"`: el archivo llega por otro lado, pero está nombrado acá
        const delCat = (ws, quien) => {
          if (ws.length && basename(ws[0]) === 'cat') for (const a of ws.slice(1)) if (!a.startsWith('-')) archivo({ ruta: a, prog: quien, porShell: ES_SHELL.has(quien) }, carpetas);
        };
        const siguiente = p.sep === '|' && partes[i + 1] ? palabras(partes[i + 1].texto) : [];
        if (siguiente.length && CORRE_ARCHIVO.has(nombreDePrograma(siguiente[0]))) delCat(t, nombreDePrograma(siguiente[0]));
        if (ES_SHELL.has(prog) || prog === 'source' || prog === '.') {
          for (const sub of substitutions(p.texto)) delCat(palabras(sub), 'bash');
          if (p.sep === '(' && /[<$]\s*$/.test(p.texto) && partes[i + 1]) delCat(palabras(partes[i + 1].texto), 'bash');   // el lector corta en el `(`
        }
        if (conGestor) {
          const g = textoDeGestor(t, prog, carpetas);
          if (g && g.noMirado) anotar(g.noMirado.ruta, g.noMirado.motivo);
          for (const x of g ? g.textos : []) {
            guardados.push({ ruta: x.ruta, texto: x.texto, shell: true });
            texto(x.texto, [x.carpeta], false, prof + 1);                // un nivel más: lo que ese texto corre, y no lo que ése corra
          }
        }
      }
      if (prof < 3) for (const sub of substitutions(p.texto)) texto(sub, carpetas, conGestor, prof + 1);
    });
    return carpetas;
  }
  /** Lo que encuentra la lectura del programa como lo busca Windows, después de la de siempre: se suma a lo leído. */
  function deWindows() {
    for (const { s, t, carpetas } of porWindows.splice(0)) {
      const tw = palabrasEnWindows(s);
      if (!tw.length || (tw.length === t.length && programaEnWindows(tw[0]) === nombreDePrograma(tw[0]))) continue;
      for (const a of archivosDePalabras(tw, programaEnWindows)) archivo(a, carpetas);
    }
  }
  return { texto, deWindows, guardados, noMirados };
}

const GESTORES = new Set(['npm', 'yarn', 'pnpm', 'bun']);
/** ¿Existe un archivo con ESE nombre exacto? (en macOS `makefile` encuentra `Makefile`: el disco no distingue mayúsculas) */
function existeExacto(ruta) {
  const path = require('path');
  try { return require('fs').readdirSync(path.dirname(ruta)).includes(path.basename(ruta)); } catch { return false; }
}
const NPM_ATAJOS = { test: 'test', t: 'test', tst: 'test', start: 'start', stop: 'stop', restart: 'restart' };
Object.setPrototypeOf(NPM_ATAJOS, null);
const CON_CARPETA = new Set(['--prefix', '-C', '--dir', '--cwd']);
const CARPETA_DESCONOCIDA = 'la carpeta del comando no se puede saber (un cd que no se puede leer)';

/**
 * El texto que corre `npm|yarn|pnpm|bun run <s>` (con sus `pre`/`post`, o los de instalar) o `make [objetivo…]`, leído de
 * `package.json` o del `Makefile` de alguna carpeta posible del comando, empezando por la última.
 * → `{ textos: [{ruta, texto, carpeta}], noMirado? }`, o null si no es eso.
 */
function textoDeGestor(t, prog, carpetas) {
  const esMake = prog === 'make' || prog === 'gmake';
  if (!GESTORES.has(prog) && !esMake) return null;
  const conocidas = carpetas.filter((c) => c !== null);
  if (!conocidas.length) return { textos: [], noMirado: { ruta: prog, motivo: CARPETA_DESCONOCIDA } };
  let primero = null;
  for (const base of [...conocidas].reverse()) {
    const r = esMake ? recetasDelComando(t, base) : scriptsDelComando(t, prog, base);
    if (r && r.textos.length) return r;
    if (r && !primero) primero = r;
  }
  return primero;
}

function scriptsDelComando(t, prog, base) {
  const path = require('path');
  let carpeta = base; let otroPaquete = false;
  const resto = [];                                                 // las palabras sueltas, y si siguen a una bandera
  let trasBandera = false;
  for (let i = 1; i < t.length; i++) {
    const x = t[i];
    if (CON_CARPETA.has(x) && t[i + 1] !== undefined) { carpeta = path.resolve(base, guionComoLoLeeBash(t[++i])); continue; }
    const pegada = /^--(?:prefix|dir|cwd)=(.+)$/.exec(x);
    if (pegada) { carpeta = path.resolve(base, guionComoLoLeeBash(pegada[1])); continue; }
    if (OTRO_PAQUETE.test(x)) { otroPaquete = true; i++; continue; }
    if (OTRO_PAQUETE_SOLO.test(x)) { otroPaquete = true; continue; }
    if (x === '--') continue;
    if (x.startsWith('-')) { trasBandera = true; continue; }
    resto.push({ x, trasBandera }); trasBandera = false;
  }
  if (prog === 'yarn' && resto[0] && resto[0].x === 'workspace') { otroPaquete = true; resto.splice(0, 2); }
  // como npm: el package.json más cercano, subiendo desde la carpeta
  let dir = carpeta;
  while (!existeExacto(path.join(dir, 'package.json')) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  if (existeExacto(path.join(dir, 'package.json'))) carpeta = dir;
  const archivo = path.join(carpeta, 'package.json');
  const leido = leerGuardado(archivo);
  let scripts = null;
  if (leido.texto !== undefined) { try { scripts = JSON.parse(leido.texto).scripts || {}; } catch { scripts = null; } }
  const tiene = (n) => Boolean(scripts) && Object.prototype.hasOwnProperty.call(scripts, n);
  let nombre = null; let instala = prog === 'yarn' && !resto.length;
  for (let k = 0; k < resto.length && !nombre && !instala; k++) {
    const { x, trasBandera: dudosa } = resto[k];
    if (VERBOS_RUN.has(x)) { nombre = resto[k + 1] ? resto[k + 1].x : null; break; }
    if (VERBOS_INSTALA.has(x)) instala = true;
    else if (prog === 'npm' && NPM_ATAJOS[x]) nombre = NPM_ATAJOS[x];
    else if (prog !== 'npm' && tiene(x)) nombre = x;                // `yarn leer`, `pnpm leer`
    else if (!dudosa) break;                                        // otro subcomando; tras una bandera puede ser su valor
  }
  if (!nombre && !instala) return otroPaquete && resto.length ? { textos: [], noMirado: { ruta: archivo, motivo: 'corre un script de otro paquete del espacio de trabajo' } } : null;
  if (leido.noMirado) return { textos: [], noMirado: { ...leido.noMirado, motivo: `package.json ${leido.noMirado.motivo}` } };
  if (leido.texto === undefined) return instala ? null : { textos: [], noMirado: { ruta: archivo, motivo: 'no hay package.json' } };
  if (!scripts) return { textos: [], noMirado: { ruta: archivo, motivo: 'package.json ilegible' } };
  const aviso = otroPaquete ? { ruta: archivo, motivo: 'corre en otro paquete del espacio de trabajo: miré sólo este package.json' } : undefined;
  const deScript = (n) => ({ ruta: `${archivo} (script «${n}»)`, texto: scripts[n], carpeta });
  if (instala) return { textos: SCRIPTS_DE_INSTALAR.filter((n) => typeof scripts[n] === 'string').map(deScript), noMirado: aviso };
  if (NO_LITERAL.test(nombre)) return { textos: [], noMirado: { ruta: archivo, motivo: 'el nombre del script lleva una variable' } };
  if (typeof scripts[nombre] !== 'string') return { textos: [], noMirado: aviso || { ruta: archivo, motivo: `package.json no tiene el script «${nombre}»` } };
  return { textos: [`pre${nombre}`, nombre, `post${nombre}`].filter((n) => typeof scripts[n] === 'string').map(deScript), noMirado: aviso };
}

function recetasDelComando(t, base) {
  const path = require('path');
  let carpeta = base; let opcionRara = null; let noEjecuta = false;
  const archivos = []; const objetivos = [];
  for (let i = 1; i < t.length; i++) {
    const x = t[i];
    if ((x === '-C' || x === '--directory') && t[i + 1] !== undefined) { carpeta = path.resolve(carpeta, guionComoLoLeeBash(t[++i])); continue; }
    if (/^-C./.test(x)) { carpeta = path.resolve(carpeta, guionComoLoLeeBash(x.slice(2))); continue; }
    if (x.startsWith('--directory=')) { carpeta = path.resolve(carpeta, guionComoLoLeeBash(x.slice('--directory='.length))); continue; }
    if ((x === '-f' || x === '--file') && t[i + 1] !== undefined) { archivos.push(t[++i]); continue; }
    const f = /^(?:-f(.+)|--file=(.+))$/.exec(x);
    if (f) { archivos.push(f[1] || f[2]); continue; }
    if (MAKE_CON_VALOR.test(x) && t[i + 1] !== undefined) { i++; continue; }
    if (MAKE_CON_NUMERO.test(x)) { if (/^\d+(?:\.\d+)?$/.test(t[i + 1] || '')) i++; continue; }
    if (/^-[IoWjl]./.test(x) || MAKE_LARGA_CONOCIDA.test(x)) continue;
    // una opción larga con valor que no se conoce puede nombrar otro archivo de recetas: lo mirado quizá no es lo que corre
    if (/^--[^=]+=/.test(x)) { opcionRara = x.slice(0, x.indexOf('=')); continue; }
    if (MAKE_NO_EJECUTA.test(x)) { noEjecuta = true; continue; }
    if (x.startsWith('-') || x.includes('=')) continue;
    objetivos.push(x);
  }
  const candidatos = ['GNUmakefile', 'makefile', 'Makefile'].map((n) => path.join(carpeta, n));
  const rutas = archivos.length ? archivos.map((a) => path.resolve(carpeta, guionComoLoLeeBash(a))) : [candidatos.find(existeExacto) || candidatos[candidatos.length - 1]];
  const ruta = rutas.join(' + ');
  let fuente = '';
  for (const r of rutas) {
    const leido = leerGuardado(r);
    if (leido.noMirado) return { textos: [], noMirado: leido.noMirado };
    if (leido.texto === undefined) return { textos: [], noMirado: { ruta: r, motivo: 'no hay Makefile' } };
    fuente += `${leido.texto}\n`;
  }
  const motivos = [];
  let mk = leerMakefile(fuente);
  // un archivo incluido puede incluir otros: se sigue hasta agotarlos o llegar al tope, y cada archivo se lee una vez
  const incluidos = new Set();
  for (let nuevos = mk.incluidos.filter((i) => !incluidos.has(i)); nuevos.length; nuevos = mk.incluidos.filter((i) => !incluidos.has(i))) {
    for (const inc of new Set(nuevos)) {
      incluidos.add(inc);
      if (incluidos.size > 8) { motivos.push('incluye más archivos de los que alcanzo a leer'); continue; }
      if (NO_LITERAL.test(inc) || /[*?[\]{}]/.test(inc)) { motivos.push(`incluye «${inc}», que no se puede leer`); continue; }
      const l = leerGuardado(inc, carpeta);
      if (l.noMirado) motivos.push(`incluye «${inc}»: ${l.noMirado.motivo}`);
      else if (l.texto !== undefined && fuente.length + l.texto.length <= MAX_ESCONDIDO * 4) fuente += `${l.texto}\n`;
      else if (l.texto !== undefined) motivos.push('incluye más texto del que alcanzo a leer');
    }
    mk = leerMakefile(fuente);
  }
  motivos.push(...mk.sinMirar());
  const textos = mk.alLeerlo.map((texto) => ({ ruta: `${ruta} (al leerlo)`, texto, carpeta }));
  // `make -n` muestra las recetas sin correrlas, pero lee el archivo: lo de `$(shell …)` corre igual, y también la regla
  // que rehace el Makefile o un archivo incluido, que make corre antes de empezar
  const pedidos = noEjecuta ? [] : (objetivos.length ? objetivos : (mk.primero ? [mk.primero] : []));
  const seRehacen = [...incluidos, ...(archivos.length ? archivos : [path.basename(rutas[0])])].filter((o) => mk.tiene(o));
  const faltan = [];
  // make corre antes los prerrequisitos, y `$(MAKE) otro` corre otro objetivo: todo eso es lo que corre este comando
  const vistos = new Set(); const cola = [...seRehacen, ...pedidos];
  let leido = 0;                                                    // lo que después hay que analizar también cuesta reloj
  while (cola.length && vistos.size < 200 && leido <= MAX_ESCONDIDO * 4) {
    const o = cola.shift();
    if (vistos.has(o)) continue;
    vistos.add(o);
    if (!mk.tiene(o)) { if (pedidos.includes(o)) faltan.push(o); continue; }   // un prerrequisito sin regla es un archivo
    const receta = mk.receta(o);
    leido += receta.length;
    if (receta) textos.push({ ruta: `${ruta} (objetivo «${o}»)`, texto: receta, carpeta });
    cola.push(...mk.deps(o), ...objetivosDeSubMake(receta));
  }
  if (cola.some((o) => !vistos.has(o))) motivos.push('tiene más objetivos de los que alcanzo a seguir');
  if (mk.recortado()) motivos.push('tiene variables más largas de las que alcanzo a expandir');
  if (faltan.length) motivos.push(`el Makefile no tiene receta para «${faltan.join('», «')}»`);
  if (opcionRara) motivos.push(`make trae una opción que no sé leer («${opcionRara}»)`);
  return { textos, noMirado: motivos.length ? { ruta, motivo: [...new Set(motivos)].join(' · ') } : undefined };
}

/** Los objetivos de los `$(MAKE) x` de una receta (los que van a otra carpeta no son de este Makefile). */
function objetivosDeSubMake(receta) {
  const out = [];
  for (const m of String(receta).matchAll(/(?:\$\(MAKE\)|\$\{MAKE\}|(?:^|[\s;&|])g?make)((?:[ \t]+[^\s;&|]+)*)/gm)) {
    const ps = m[1].trim().split(/\s+/).filter(Boolean);
    if (ps.some((p) => p === '-C' || p.startsWith('-C') || p.startsWith('--directory') || p === '-f')) continue;
    out.push(...ps.filter((p) => !p.startsWith('-') && !p.includes('=')));
  }
  return out;
}

/**
 * Un Makefile como lo lee make, en lo que cambia qué corre: condicionales, `define`, variables, `.DEFAULT_GOAL`,
 * `.RECIPEPREFIX` y `$(shell …)` fuera de las recetas. Las dos ramas de un condicional cuentan: cuál corre no se sabe.
 * → `{ tiene(o), receta(o), deps(o), primero, alLeerlo: [textos que corren al leer el archivo], incluidos, recortado(),
 * sinMirar(): [lo que quedó afuera de sus topes] }`.
 */
function leerMakefile(texto) {
  const crudo = new Map(); const deps = new Map(); const vars = new Map();
  const conShell = []; const incluidos = [];
  let primero = null; let defecto = null; let actuales = null; let enDefine = null; let prefijo = '\t';
  const sumar = (l) => { const r = l.replace(/^\s*[@+-]+\s*/, ''); for (const o of actuales) crudo.set(o, (crudo.get(o) ? `${crudo.get(o)}\n` : '') + r); };
  for (const l of texto.replace(/\\\r?\n[ \t]*/g, ' ').split(/\r?\n/)) {
    // `$(shell …)` corre al leer el archivo en cualquier renglón que no sea una receta: se mira sin importar dónde esté
    if (enDefine) {
      if (/^\s*endef\b/.test(l)) enDefine = null;
      else { vars.set(enDefine, `${vars.get(enDefine) || ''}${l}\n`); if (TIENE_SHELL.test(l)) conShell.push(l); }
      continue;
    }
    if (l.startsWith(prefijo) && actuales) { sumar(l.slice(prefijo.length)); continue; }
    const s = l.trim();
    if (!s || s.startsWith('#')) continue;
    if (TIENE_SHELL.test(s)) conShell.push(s);
    if (/^(?:ifeq|ifneq|ifdef|ifndef|else|endif)\b/.test(s)) continue;
    const def = /^(?:(?:override|export)\s+)*define\s+(\S+)/.exec(s);
    if (def) { enDefine = def[1]; vars.set(enDefine, ''); continue; }
    const inc = /^-?s?include\s+(.+)$/.exec(s);
    if (inc) { incluidos.push(...inc[1].trim().split(/\s+/)); continue; }
    const asig = /^(?:(?:override|export)\s+)*([^\s:#=+?!]+)\s*(::?:?|\+|\?|!)?=\s*(.*)$/.exec(s);
    if (asig) {
      const [, n, op, v] = asig;
      vars.set(n, op === '+' && vars.has(n) ? `${vars.get(n)} ${v}` : v);
      if (n === '.DEFAULT_GOAL') defecto = v.trim();
      if (n === '.RECIPEPREFIX' && v) prefijo = v[0];
      if (op === '!') conShell.push(v);                             // `X != comando` también corre al leer el archivo
      continue;
    }
    const m = /^([^\s:#=][^:=]*?)\s*::?(?!=)([^;#]*)(?:;([^#]*))?/.exec(s);
    if (!m) continue;
    if (/^\s*[^\s=]+\s*[:+?]?=/.test(m[2])) continue;               // una variable de objetivo no es una regla
    actuales = m[1].trim().split(/\s+/);
    const prev = m[2].replace(/\|/g, ' ').trim().split(/\s+/).filter(Boolean);
    for (const o of actuales) { if (!crudo.has(o)) crudo.set(o, ''); deps.set(o, [...(deps.get(o) || []), ...prev]); }
    if (!primero) primero = actuales.find((o) => !o.startsWith('.') && !o.includes('%')) || null;
    if (m[3] !== undefined && m[3].trim()) sumar(m[3]);
  }
  // con tope también dentro de cada pasada: miles de referencias a una variable larga no pueden llenar la memoria. Lo que
  // no entra queda sin expandir y se avisa: ahí puede esconderse un comando
  let recortado = false;
  const expandir = (s) => {
    let a = s;
    for (let i = 0; i < 6; i++) {
      let tam = a.length;
      const poner = (x, n) => {
        if (!vars.has(n)) return x;
        if (tam + vars.get(n).length > MAX_ESCONDIDO) { recortado = true; return x; }
        tam += vars.get(n).length;
        return vars.get(n);
      };
      const b = a.replace(/\$[({]([A-Za-z_.][\w.-]*)[)}]/g, poner).replace(/\$\(call\s+([\w.-]+)[^)]*\)/g, poner);
      if (b === a) return a;
      a = b;
    }
    recortado = true;                                               // seis pasadas y todavía cambia
    return a;
  };
  const comoShell = (s) => expandir(s).replace(/\$\{(?:shell\s+|call\s+shell\s*,\s*)([^{}]*)\}/g, '$($1)')
    .replace(/\$\((?:shell\s+|call\s+shell\s*,\s*)/g, '$(').replace(/\$\$/g, '$');
  return {
    tiene: (o) => crudo.has(o),
    receta: (o) => comoShell(crudo.get(o) || ''),                   // se expande sólo lo que corre
    deps: (o) => (deps.get(o) || []).flatMap((x) => expandir(x).trim().split(/\s+/)).filter(Boolean),
    primero: defecto ? expandir(defecto) : primero,
    alLeerlo: conShell.slice(0, MAX_SHELL_DE_MAKE).map(comoShell),
    incluidos: [...new Set(incluidos)].slice(0, MAX_INCLUDES_DE_MAKE).map(expandir),
    recortado: () => recortado,
    sinMirar: () => [
      ...(conShell.length > MAX_SHELL_DE_MAKE ? ['tiene más `$(shell …)` de los que alcanzo a mirar'] : []),
      ...(conShell.some((s) => /\$\{shell\s/.test(comoShell(s))) ? ['tiene un `${shell …}` que no alcanzo a leer'] : []),
      ...(conShell.some((s) => NOMBRE_CALCULADO.test(comoShell(s))) ? ['tiene una función de nombre calculado que no alcanzo a leer'] : []),
      ...(new Set(incluidos).size > MAX_INCLUDES_DE_MAKE ? ['incluye más archivos de los que alcanzo a leer'] : []),
    ],
  };
}

/** ¿El texto de shell llama a la puerta? Mira también adentro de `$(…)`, de `eval` y de `bash -c`, y detrás de envoltorios. */
function llamaALaPuerta(texto, sp, anotar, prof = 0) {
  if (prof > 3) return false;
  // un patrón de `case` y los elementos de un arreglo están en renglón de comando sin ser comandos
  const sinCase = String(texto).replace(/^[ \t]*[^\s()=]+\)(?=\s|$)/gm, '');
  // sólo hasta el último `)`: sin un cierre por delante, cada `x=(` recorrería todo el resto del texto
  const fin = sinCase.lastIndexOf(')') + 1;
  const limpio = sinCase.slice(0, fin).replace(/(^|[\s;])[A-Za-z_]\w*\+?=\([^)]*\)/g, '$1') + sinCase.slice(fin);
  let partes;
  try { partes = sp.segmentos(limpio); } catch { anotar('no se pudo partir en comandos'); return false; }
  const adentro = (s) => llamaALaPuerta(s, sp, anotar, prof + 1);
  // el cuerpo de un heredoc que alimenta un shell son comandos
  for (const h of sp.heredocs(limpio)) {
    const fin = limpio.indexOf('\n', h.indice);
    const linea = limpio.slice(limpio.lastIndexOf('\n', h.indice) + 1, fin < 0 ? limpio.length : fin);
    if (/(?:^|[\s|])(?:ba|z|k|da)?sh(?:\s|$)/.test(linea) && adentro(h.cuerpo)) return true;
  }
  return partes.some(({ texto: s }) => {
    const t = sinEnvoltorios(tokensDeSegmento(s, sp.tokens, sp.PREFIJOS));
    if (t.length) {
      const b = basename(t[0]);
      if (t[0] === PUERTA || b === NOMBRE_PUERTA) return true;
      if (b === 'eval' && adentro(t.slice(1).join(' '))) return true;
      const c = SHELLS.has(b) ? t.indexOf('-c') : -1;
      if (c > 0 && t[c + 1] !== undefined && adentro(t[c + 1])) return true;
    }
    return sp.substitutions(s).some(adentro);
  });
}

/**
 * El juicio de los guiones guardados: frena si alguno nombra un llavero declarado, un host declarado como producción, o
 * (en un texto de shell) la puerta en posición de programa. Sólo consulta el índice si algún texto nombra algo de bases
 * o un host que el índice guardado recuerda: consultarlo puede reconstruirlo, y eso no se paga por cada guion.
 * → `{ ruta, que, causa }` del primero que frena, o null.
 */
function guardadoQueFrena(guardados, sp, { leerIndice, recordados, anotar }) {
  const conTexto = guardados.filter((g) => typeof g.texto === 'string' && g.texto);
  if (!conTexto.length) return null;
  for (const g of conTexto) {
    if (g.shell && llamaALaPuerta(g.texto, sp, (motivo) => anotar(g.ruta, motivo))) return { ruta: g.ruta, que: 'llama a la puerta de producción', causa: 'base-de-produccion' };
  }
  const rec = recordados();
  const conocidos = (rec.hosts || []).map((h) => String(h).toLowerCase());
  const conSenal = (g) => /tycon-prod-/i.test(g.texto) || CRUDO.test(g.texto) || /\.database\.windows\.net/i.test(g.texto);
  // con el índice ilegible no se sabe qué hosts recordar: todo guion es candidato (consultar el índice lo rearma)
  const candidatos = rec.hosts === null ? conTexto : conTexto.filter((g) => {
    if (conSenal(g)) return true;
    const bajo = g.texto.toLowerCase();
    return conocidos.some((h) => bajo.includes(h));
  });
  // sin índice guardado, lo que no tiene otra señal no se mira: se dice, para que no parezca mirado
  if (rec.falta) for (const g of conTexto) if (!candidatos.includes(g)) anotar(g.ruta, `${rec.falta}: un host de producción que nombre no se buscó`);
  if (rec.ilegible) anotar(conTexto[0].ruta, `${rec.ilegible}: se miran todos los guiones contra el índice rearmado`);
  if (!candidatos.length) return null;
  const indice = leerIndice();
  if ((indice.errores || []).length) anotar(candidatos[0].ruta, 'hay catálogos de producción que no se pudieron leer: lo que declaran no se miró');
  const prod = Object.entries(indice.hosts || {}).filter(([, h]) => h && h.ambiente === 'produccion');
  const llaveros = [...new Set(prod.map(([, h]) => h.llavero).filter(Boolean))];
  // el nombre suelto, o pegado a su bandera (`-s<llavero>`, `-S<host>`)
  const inicio = (seguro) => `(?:(?<!${seguro})|(?<=(?:^|\\s)-[A-Za-z]))`;
  for (const g of candidatos) {
    for (const l of llaveros) if (new RegExp(`${inicio('[\\w.-]')}${escRe(l)}(?![\\w.-])`).test(g.texto)) return { ruta: g.ruta, que: `nombra el llavero de producción «${l}»`, causa: 'llavero' };
    for (const [h] of prod) if (new RegExp(`${inicio('[\\w-]')}${escRe(h)}(?![\\w-])`, 'i').test(g.texto)) return { ruta: g.ruta, que: `nombra el servidor de producción «${h}»`, causa: 'base-de-produccion' };
  }
  return null;
}

// ── automatizar la pantalla: el cuadro de producción lo contesta una persona ────────────────────
const NOMBRA_SYSTEM_EVENTS = /System\s+Events|com\.apple\.systemevents/i;
const ACCION_DE_PANTALLA = /\b(?:click|keystroke|key\s+(?:code|down|up)|key(?:Code|Down|Up)|perform\s+action|performAction|AXPress|AXConfirm)\b/i;
const apretaLaPantalla = (codigo) => NOMBRA_SYSTEM_EVENTS.test(codigo) && ACCION_DE_PANTALLA.test(codigo);
/** ¿Algún texto que corre aprieta botones de la pantalla? (`cliclick`, o el código que recibe `osascript`) */
function automatizaLaPantalla(textos, tokens, PREFIJOS, segmentos) {
  for (const x of textos) {
    if (x.osascript && apretaLaPantalla(x.texto)) return true;
    if (!(x.shell || x === textos[0])) continue;
    let partes = [];
    try { partes = segmentos(x.texto); } catch { continue; }         // lo anota el mirador, que parte los mismos textos
    for (const { texto: s } of partes) {
      const t = sinEnvoltorios(tokensDeSegmento(s, tokens, PREFIJOS));
      const p = t.length ? basename(t[0]).toLowerCase() : '';
      if (p === 'cliclick') return true;
      if (p !== 'osascript') continue;
      const codigo = t.filter((_, i) => i > 0 && t[i - 1] === '-e');   // varios `-e` son un solo programa
      if (apretaLaPantalla(codigo.join('\n'))) return true;
    }
  }
  return false;
}

/**
 * ¿El cuerpo del heredoc que empieza en `indice` (posición del `<<`) se EJECUTA como shell?
 *
 * La regla (2026-09-16): el cuerpo es COMANDOS si en la línea del `<<` hay un programa que ejecuta lo
 * que recibe (`bash <<EOF`, `sudo bash <<EOF`, `ssh host bash <<EOF`, `cat <<EOF | bash`, `xargs rm
 * <<EOF`), o si no se puede saber qué lo consume (`$CMD <<EOF`, una línea sin programa). Es CONTENIDO
 * si va a un archivo (`cat > x <<EOF`, `tee x <<EOF`) o a otro intérprete (python, node, sqlcmd, un
 * YAML a kubectl): sus rutas son datos. El destino de la redirección se juzga aparte, en la línea.
 * 🔴 Con UNA excepción, por el lado seguro: si este mismo comando después EJECUTA el archivo al que
 * redirigió el heredoc con un shell (`cat > /tmp/x.sh <<'SH' … SH; bash /tmp/x.sh`, `chmod +x … &&
 * ./x.sh`), el cuerpo sí son comandos de este comando — «escribo un guion y lo corro» es el camino
 * fácil que la regla (d) de `textosEscondidos` cierra, y ahí el archivo todavía no existe para leerlo
 * del disco. Si el destino o lo ejecutado no son literales (`cat > "$F"` … `bash "$F"`), es duda, y
 * la duda frena.
 * @returns {boolean}
 */
function heredocAlimentaShell(cmd, indice, partes, tokens, PREFIJOS, vars, expandir) {
  const path = require('path');
  const { segmentos, parseSimpleCommand, OPERADOR_HEREDOC } = require(path.join(__dirname, '..', 'lib', 'shell-parse.js'));
  const ini = cmd.lastIndexOf('\n', indice) + 1;
  const finLinea = cmd.indexOf('\n', indice);
  const linea = cmd.slice(ini, finLinea < 0 ? cmd.length : finLinea)
    .replace(new RegExp(OPERADOR_HEREDOC.source, 'g'), ' ');     // sin los operadores: queda el comando
  // 🔴 Sin cortar en `$(…)`: `T=$(date …) && cat > "$D/x" <<'EOF'` partido en el `$(` dejaba un segmento `T=` «sin
  // programa», que se leía como duda, y el cuerpo (el CONTENIDO de un archivo) se juzgaba como comandos (medición T30 de la
  // tanda A, segunda corrida: un freno falso con un cuerpo que mencionaba `.tycon/…` en prosa).
  const segs = segmentos(linea, { keepSubst: true });
  if (!segs.length) return true;                                  // `<<EOF` solo: no sé quién lo consume
  const destinos = [];                                            // a qué archivos se redirige la línea
  let destinoOpaco = false;
  for (const { texto } of segs) {
    // una asignación sola (`T=$(date)`, `D="…"`) no lee la entrada estándar: no consume el heredoc
    const ppL = parseSimpleCommand(texto);
    if (!ppL.words.length && ppL.assignments.length && !ppL.redirections.length) continue;
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    if (!t.length) return true;                                   // un segmento sin programa: duda
    if (NO_LITERAL.test(t[0])) return true;                       // `$CMD <<EOF`: no sé qué corre
    if (CONSUME_COMO_SHELL_SI_ES_PROGRAMA.has(basename(t[0]))) return true;
    if (t.some((x) => CONSUME_COMO_SHELL.has(basename(x).toLowerCase()))) return true;
    // `> destino`, `>> destino`, `&> destino`, `>| destino` (no `2>&1`), y los argumentos de `tee`
    const red = /(?:^|\s)(?:\d?>>?\|?|&>>?)\s*(?!&)("[^"]+"|'[^']+'|\S+)/g;
    let m; while ((m = red.exec(texto))) destinos.push(sinComillas(m[1]));
    if (basename(t[0]) === 'tee') for (const a of t.slice(1)) if (!a.startsWith('-')) destinos.push(a);
  }
  if (!destinos.length) return false;                             // va a python, a un YAML, a la pantalla
  const resolver = (x) => {
    if (!expandir) return NO_LITERAL.test(x) ? null : path.resolve(x.replace(/^~(?=\/|$)/, process.env.HOME || ''));
    const r = NO_LITERAL.test(x) ? expandir(x, vars) : x;
    return r === null || NO_LITERAL.test(r) ? null : path.resolve(r.replace(/^~(?=\/|$)/, process.env.HOME || ''));
  };
  const rutasDestino = destinos.map(resolver);
  if (rutasDestino.some((r) => r === null)) destinoOpaco = true;
  // ¿este comando ejecuta alguno de esos archivos? (con un shell, o directo — intérprete desconocido)
  const SHELL_DE_ARCHIVO = new Set(['sh', 'bash', 'zsh', 'ksh', 'dash', 'source', '.']);
  let ejecutaOpaco = false;
  for (const { texto } of partes) {
    // una asignación sola (`D="…/x-$T"`) no ejecuta nada: leída como programa sin resolver, volvía «duda» al cuerpo
    if (!parseSimpleCommand(texto).words.length) continue;
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    if (!t.length) continue;
    const prog = basename(t[0]);
    let candidatos = [];
    if (SHELL_DE_ARCHIVO.has(prog)) candidatos = t.slice(1).filter((a) => a && !a.startsWith('-'));
    else if (/^\.?\//.test(t[0]) || NO_LITERAL.test(t[0])) candidatos = [t[0]];
    else if (CORRE_ARCHIVO.has(prog)) continue;                   // python/node corren el archivo: es contenido suyo, no shell
    for (const a of candidatos) {
      const r = resolver(a);
      if (r === null) { ejecutaOpaco = true; continue; }
      if (rutasDestino.includes(r)) return true;                  // lo escribe y lo corre: son comandos de este comando
    }
  }
  return (destinoOpaco && ejecutaOpaco) || (destinoOpaco && partes.some(({ texto }) => {
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    return t.length > 0 && (SHELL_DE_ARCHIVO.has(basename(t[0])) || /^\.?\//.test(t[0]));
  })) || (ejecutaOpaco && rutasDestino.some((r) => r !== null));  // un lado sin resolver y el otro con algo: duda
}

/**
 * ¿El cuerpo del heredoc que empieza en `indice` es SÓLO el contenido de un archivo que este comando no ejecuta?
 *
 * Se decide por LISTA CERRADA, no por «nadie lo corre»: verdadero sólo si
 *   - TODOS los tramos del comando corren un programa inofensivo (`INOFENSIVOS`), sin prefijos (`sudo`, `env`) ni
 *     asignaciones (`PATH=…` cambia qué corre después), y sin `$(…)`, comillas invertidas, `<(…)`/`>(…)`, paréntesis
 *     ni llaves fuera de los cuerpos (un `python3 > out <<EOF` queda afuera: python no está en la lista);
 *   - cada destino que escribe cualquier tramo (`>`, `>|`, `&>` y los argumentos de `tee`, leídos por el parser del
 *     shell) es un archivo con nombre literal, sin comodines, sin anexar, bajo la carpeta personal o una temporal por su
 *     ruta real, fuera de `~/Library` y sin carpetas ocultas (`~/.zshrc`, `.git/hooks/`); no se llama como un guion que
 *     otro corre (`Makefile`, `package.json`, `*.sh`…, exista o no) y, si ya existe, no es un enlace ni tiene permiso de
 *     ejecución. Un error del sistema de archivos que no sea «no existe», o un destino relativo sin la carpeta del
 *     evento, cuenta como duda.
 * Medido con la primera versión, que liberaba el cuerpo si «ningún tramo corre el archivo»: 68 caminos de ejecución
 * pasaban (`bash -c 'bash x'`, `sh < x`, `cat x | sh`, `xargs`, `tee >(sh)`, `PATH=.:$PATH x`, `cat >> ~/.bashrc`,
 * un `node -e` que carga el archivo, `make`…). Con la lista, cualquier otro programa vuelve a juzgar el cuerpo como siempre.
 * Ese contenido no se lee buscando servidores ni el Llavero: `const server = …` en un archivo de código cumplía la cadena
 * de conexión `Server=` y frenaba. Ante cualquier duda, falso.
 * @returns {boolean}
 */
// la carpeta en que corre el comando (la del evento): contra ella se resuelve un destino relativo
let carpetaDelComando = null;
// sin `chmod`: volvería ejecutable lo que se acaba de escribir
const INOFENSIVOS = new Set(['cat', 'tee', 'mkdir', 'touch', 'echo', 'printf', 'ls', 'true']);
function heredocSoloAArchivo(cmd, indice, partes, tokens, PREFIJOS, vars, expandir) {
  const path = require('path');
  const os = require('os');
  const fs = require('fs');
  const { parseSimpleCommand, sinHeredocs, heredocs } = require(path.join(__dirname, '..', 'lib', 'shell-parse.js'));
  // una variable entre llaves sin nada más (`${CLAUDE_JOB_DIR}`) es la misma variable: no cuenta como llave; y un
  // paréntesis o una llave entre comillas es texto (`--title "fix(freno): …"`), salvo `$(`, `${` y la comilla invertida
  // entre comillas dobles, que el shell sí corre o expande
  if (/\$\(|`|[<>]\(|[(){}]/.test(sinTextoEntreComillas(sinHeredocs(cmd)).replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, '$V'))) return false;
  // Con el delimitador sin comillas (`<<EOF`) el shell expande el cuerpo: un `$(…)` o una comilla invertida adentro SE
  // EJECUTA. Sólo se libera un cuerpo con delimitador entre comillas, o sin `$` ni comillas invertidas.
  // El cierre es el del shell (`<<\EOF` y `<<E"OF"` cierran en `EOF`); el delimitador, de letras, números, `_`, `.` y `-`
  const h = heredocs(cmd).find((x) => x.indice === indice);
  if (!h || !/^[A-Za-z0-9_.-]+$/.test(h.delim) || (!h.comillas && /[$`]/.test(h.cuerpo))) return false;
  // Todos los tramos, no sólo la línea del `<<`: un `echo … > ~/.zshrc` al lado también escribe. Las redirecciones las
  // lee el parser del shell (`>&archivo` y `a>archivo` también escriben; una regex con espacio delante no las veía).
  const destinos = [];
  const guiones = [];
  let conCd = false;
  for (const { texto } of partes) {
    const pp = parseSimpleCommand(texto);
    // una asignación sola cambia qué corre después (`PATH=/tmp/b:$PATH; ls` con `/tmp/b/ls` recién escrito): afuera
    if (!pp.words.length || pp.assignments.length) return false;
    const t = tokens(texto.trim());
    if (!t.length) return false;
    // `cd` no corre nada; después de un `cd`, un destino relativo ya no se resuelve contra la carpeta del evento
    if (t[0] === 'cd') conCd = true;
    // sin ruta ni prefijo: `cat`, no `/x/cat` ni `sudo cat`
    else if (!INOFENSIVOS.has(t[0]) && !abrePedidoConTexto(t) && !leeSinCorrer(t)) {
      // un guion que ya estaba en el disco, corrido por node o python sin opciones: se mira abajo, con los destinos
      const guion = guionQueLee(t);
      if (!guion) return false;
      guiones.push(guion);
    }
    for (const r of pp.redirections) {
      if (r.dup && /^\d+$/.test(String(r.target))) continue;       // `2>&1`: no es un archivo
      if (!r.write) continue;                                      // `< x`: lee, no escribe
      if (r.dup || !['>', '>|', '&>'].includes(r.op)) return false; // anexar (`>>`) u otra forma que no leo
      destinos.push(sinComillas(String(r.target)));
    }
    if (t[0] === 'tee') {
      const args = pp.words.slice(1).filter((w) => w !== '__HEREDOC__');
      if (args.some((a) => /^-/.test(a))) return false;            // `tee -a` y banderas que no sé leer
      destinos.push(...args.map(sinComillas));
    }
  }
  const casa = os.homedir();
  const raices = [casa, '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];
  // Cada error que no sea «no existe» vuelve null (= se juzga el cuerpo): un permiso negado o un enlace en bucle no son
  // «una ruta normal». Una carpeta que todavía no existe se juzga por su antecesor más cercano que sí, por su ruta real.
  const real = (p) => {
    const resto = [];
    for (let actual = p; ; actual = path.dirname(actual)) {
      try { return path.join(fs.realpathSync(actual), ...resto.reverse()); } catch (e) {
        if (e.code !== 'ENOENT' || actual === path.dirname(actual)) return null;
        try { fs.lstatSync(actual); return null; } catch { /* no existe ni como enlace: se sube */ }   // un enlace roto
        resto.push(path.basename(actual));
      }
    }
  };
  // Las variables de la sesión que el freno ve con el mismo valor que el shell (las dos las hereda de Claude Code): la
  // carpeta de trabajo de una sesión de fondo, la temporal y la casa. Sólo rutas absolutas sin nada que el shell vuelva a
  // leer; las del comando no llegan acá, porque un comando con una asignación ya no es sólo contenido
  // En Windows esa carpeta llega con barras invertidas (`C:\…\jobs\abc`): es la misma ruta que con `/`
  const enWindows = process.platform === 'win32';
  const delEntorno = {};
  for (const n of ['CLAUDE_JOB_DIR', 'TMPDIR', 'HOME']) {
    const v = enWindows ? (process.env[n] || '').replace(/\\/g, '/') : process.env[n];
    if (v && path.isAbsolute(v) && !/[$`*?[\]{}\\\s'"]/.test(v)) delEntorno[n] = v;
  }
  const resolver = (x) => {
    const escrita = NO_LITERAL.test(x) ? (expandir ? expandir(x, { ...delEntorno, ...vars }) : null) : x;
    if (escrita === null || NO_LITERAL.test(escrita) || /[*?[\]{}\\]/.test(escrita)) return null;
    if (enWindows && escrita.startsWith('//')) return null;          // una carpeta de la red
    const r = comoLaLeeBash(escrita);
    if (/^~(?!\/|$)/.test(r)) return null;                           // `~otro/x`: la carpeta de otro usuario
    if (!path.isAbsolute(r) && !/^~/.test(r) && (!carpetaDelComando || conCd)) return null;   // relativa sin la carpeta del evento
    const abs = path.resolve(carpetaDelComando || '/', r.replace(/^~(?=\/|$)/, casa));
    if (abs === '/dev/null') return abs;
    // un guion que otro corre (`make`, `npm`, `bash x.sh`, en este comando o en el siguiente) no es contenido, exista o no
    // sin mayúsculas: el disco de la Mac no las distingue, y `make` encuentra un `MAKEFILE`
    if (/^(?:makefile|gnumakefile|package\.json|dockerfile|.*\.(?:sh|bash|zsh|command))$/i.test(path.basename(abs))) return null;
    // el archivo, si ya existe, no puede ser un enlace ni tener permiso de ejecución
    let st = null;
    try { st = fs.lstatSync(abs); } catch (e) { if (e.code !== 'ENOENT') return null; }
    if (st && (st.isSymbolicLink() || !st.isFile() || (st.mode & 0o111))) return null;
    // la carpeta, por su ruta real: un enlace a `~/.git/hooks` no cuenta como `/tmp`
    const dir = real(path.dirname(abs));
    return dir === null ? null : path.join(dir, path.basename(abs));
  };
  const casaReal = real(casa) || casa;
  // en Windows la carpeta temporal es la del usuario; su ruta real puede ser otra, como la de la casa
  if (enWindows) {
    const temporal = path.resolve(os.tmpdir());
    raices.push(temporal, real(temporal) || temporal);
  }
  // `/dev/null` no es un destino: sin otro, el cuerpo no va a ningún archivo y no hay nada que liberar
  const rutas = destinos.map(resolver).filter((r) => r !== '/dev/null');
  if (!rutas.length) return false;
  // comparado en minúsculas: `~/library/LaunchAgents` es `~/Library/LaunchAgents` en el disco de la Mac
  const bajo = (r, raiz) => r.toLowerCase().startsWith(raiz.toLowerCase() + path.sep);
  // La carpeta de trabajo de esta sesión de fondo vive adentro de la carpeta oculta de Claude Code, y nada corre lo que
  // se deja ahí: cuenta como una temporal, con la misma regla de carpetas ocultas para lo que va debajo. Sólo la de esta
  // sesión (la de su variable), y sólo si de verdad está en `jobs/` de la carpeta de Claude Code de esta casa
  const deLaSesion = (() => {
    const j = delEntorno.CLAUDE_JOB_DIR;
    if (!j) return null;
    let claude;
    try { claude = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).claudeDir(casaReal); } catch { return null; }
    const rj = real(j);
    if (!rj || !claude) return null;
    const relativa = path.relative(path.join(claude, 'jobs'), rj);
    return relativa && !relativa.includes(path.sep) && !relativa.startsWith('.') ? rj : null;
  })();
  const sinOcultas = (r, desde) => !r.slice(desde.length).split(path.sep).some((parte) => parte.startsWith('.'));
  const aDondeVa = rutas.every((r) => r !== null && ((deLaSesion && bajo(r, deLaSesion) && sinOcultas(r, deLaSesion))
    || ([...raices, casaReal].some((raiz) => bajo(r, raiz))
    && !bajo(r, path.join(casa, 'Library')) && !bajo(r, path.join(casaReal, 'Library'))
    && !r.split(path.sep).some((parte) => parte.startsWith('.')))));
  if (!aDondeVa || !guiones.length) return aDondeVa;
  // Con un guion de node o python al lado (`node scripts/lint.js x.md`), lo escrito tiene que ser texto que ningún
  // intérprete carga como código (`.md` o `.txt`), y el guion uno que ya estaba en el disco y no es lo escrito
  if (conCd || !carpetaDelComando || !rutas.every((r) => /\.(?:md|txt)$/i.test(r))) return false;
  return guiones.every((g) => {
    const abs = path.resolve(carpetaDelComando, g.replace(/^~(?=\/)/, casa));
    let st;
    try { st = fs.lstatSync(abs); } catch { return false; }
    // uno de la carpeta temporal es recién hecho: puede correr lo que recibe
    if (!st.isFile() || guionRecienHecho(abs)) return false;
    const dir = real(path.dirname(abs));
    return dir !== null && !rutas.includes(path.join(dir, path.basename(abs)));
  });
}

/**
 * Lo que puede ir al lado de un heredoc que se guarda en un archivo (`cat > x.md <<'EOF' … EOF` y `git status`) sin
 * correr lo escrito (T-1184). Lista cerrada: lectores sin las opciones con que corren un programa, y git con un
 * subcomando que lee. Afuera quedan los que copian, mueven o cambian permisos (`cp`, `mv`, `chmod`), los que escriben
 * otro archivo (`sort -o`, `uniq a b`), `find` (`-exec`) y los que abren un programa (`less`, `code`).
 */
const COLA_QUE_LEE = new Set(['cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'stat', 'ls', 'file', 'diff', 'cmp',
  'shasum', 'md5', 'basename', 'dirname', 'realpath', 'readlink', 'cut', 'tr', 'column', 'nl', 'jq', 'pwd', 'date']);
const GIT_COLA_QUE_LEE = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'rev-parse', 'branch', 'add', 'blame']);
/** ¿El tramo `t` (sin prefijos ni ruta en el programa) sólo lee lo que nombra? */
function leeSinCorrer(t) {
  if (!t.length) return false;
  if (t[0] === 'git') {
    // el subcomando, sin opciones globales delante: `-C`, `-c` y `--git-dir` cambian qué lee y qué corre
    return GIT_COLA_QUE_LEE.has(t[1]) && gitQueLee(t);
  }
  if (!COLA_QUE_LEE.has(t[0])) return false;
  const op = OPCIONES_QUE_EJECUTAN[t[0]];
  return !op || !t.slice(1).some((x) => op.test(desescapar(x)));
}
/** El guion de `node <guion> …` o `python3 <guion> …`, sin opciones del intérprete y escrito tal cual; si no, null. */
function guionQueLee(t) {
  if (!['node', 'python3', 'python'].includes(t[0]) || t.length < 2) return null;
  const g = t[1];
  if (!/^[\w./~@+-]+$/.test(g) || g.startsWith('-') || !/\.(?:m?js|cjs|py)$/.test(g)) return null;
  return g;
}

/**
 * El comando sin el texto que va entre comillas, para buscar lo que el shell corre: lo de comillas simples (también
 * `$'…'`) se va entero; de lo de comillas dobles quedan sólo `$(`, `${` y la comilla invertida, que ahí también corren
 * o se expanden. Una barra fuera de comillas se lleva el carácter que sigue. Una comilla sin cerrar deja el resto como
 * está: la duda la decide el llamador.
 */
function sinTextoEntreComillas(s) {
  let res = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; res += '_'; continue; }
    if (c === "'" || (c === '$' && s[i + 1] === "'")) {
      const desde = c === '$' ? i + 2 : i + 1;
      let fin = desde;
      while (fin < s.length && s[fin] !== "'") { if (c === '$' && s[fin] === '\\') fin++; fin++; }
      if (fin >= s.length) return res + s.slice(i);
      res += "''";
      i = fin;
      continue;
    }
    if (c === '"') {
      let fin = i + 1;
      let dentro = '';
      while (fin < s.length && s[fin] !== '"') {
        if (s[fin] === '\\') { fin += 2; continue; }
        // una variable entre llaves sin nada más es la variable; otra forma de `${…}` queda para el llamador
        const variable = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}/.exec(s.slice(fin));
        if (variable) { fin += variable[0].length; continue; }
        if (s[fin] === '`' || (s[fin] === '$' && (s[fin + 1] === '(' || s[fin + 1] === '{'))) dentro += s[fin] === '`' ? '`' : `$${s[fin + 1]}`;
        fin++;
      }
      if (fin >= s.length) return res + s.slice(i);
      res += `"${dentro}"`;
      i = fin;
      continue;
    }
    res += c;
  }
  return res;
}

/**
 * ¿Este tramo abre o edita un pedido o una incidencia con la herramienta de línea de comandos de la plataforma (`pr` o
 * `issue`, con `create`, `edit` o `comment`)? Lee su texto de un archivo y no lo corre: puede ir al lado de un heredoc
 * que escribe ese archivo. Sólo esos subcomandos, escritos tal cual: el programa sin ruta ni prefijo, y sin ninguna
 * opción antes del subcomando
 */
function abrePedidoConTexto(t) {
  return t[0] === 'gh' && ['pr', 'issue'].includes(t[1]) && ['create', 'edit', 'comment'].includes(t[2]);
}

/** Índices de los tokens cuyo basename (des-escapado) es alguno de `nombres`, en CUALQUIER posición. */
// 🔴 Sin mayúsculas/minúsculas: PowerShell no las distingue, y `Invoke-Sqlcmd` (la forma real, que
// es como la escribe todo el mundo) no coincidía con la lista, que está en minúscula. El freno
// escucha el matcher PowerShell desde el primer día, así que el agujero era de parseo, no de alcance
// (revisores, 2026-09-15).
function dondeEsta(t, nombres) {
  const out = [];
  for (let i = 0; i < t.length; i++) if (nombres.has(basename(t[i]).toLowerCase())) out.push(i);
  return out;
}

/** @returns {string|null} el motivo del freno, o null si ese `security` es legítimo */
function juzgarSecurity(t0) {
  // `security -q find-generic-password …`: las opciones globales van ANTES del subcomando, y el
  // freno tomaba `-q` como subcomando y dejaba pasar (revisores, 2026-09-15). Se saltean
  // las opciones globales (menos -i, que es la peligrosa y se juzga abajo).
  let k = 1;
  while (k < t0.length && /^-[a-zA-Z]+$/.test(t0[k]) && t0[k] !== '-i') k++;
  const t = [t0[0], ...t0.slice(k)];
  const sub = t[1] || '';
  // `security -i` lee los subcomandos de la ENTRADA ESTÁNDAR: el que importa no está en el texto que
  // el freno puede ver (pase adversarial 2026-09-15). No se puede juzgar → no pasa.
  if (sub === '-i' || sub === '--interactive') return 'ese comando abre `security` en modo interactivo: los subcomandos viajan por la entrada estándar y el freno no puede verlos.';
  const SIEMPRE = new Set(['dump-keychain', 'export']);
  if (SIEMPRE.has(sub)) return `ese comando vuelca secretos del Llavero (\`security ${sub}\`).`;
  const CAMBIA = new Set(['add-generic-password', 'set-generic-password-partition-list', 'delete-generic-password']);
  const LEE = new Set(['find-generic-password', 'find-internet-password']);
  if (!CAMBIA.has(sub) && !LEE.has(sub)) return null;                       // `security help`, `man security`…

  // El servicio: `-s <valor>`. 🔴 La ÚLTIMA ocurrencia, como getopt: con `-s inocente -s tycon-prod-x`
  // el binario usa la última y el freno miraba la primera (pase adversarial 2026-09-15).
  let servicio = null; let servicioLiteral = false;
  for (let i = 2; i < t.length; i++) {
    // «literal» = sin variables Y sin comodines ni llaves: `-s {tycon-prod-acme,}` o `-s tycon-pro?-acme`
    // los resuelve el shell después del freno (revisores, 2026-09-15)
    if (t[i] === '-s' && t[i + 1] !== undefined) { servicio = t[i + 1]; servicioLiteral = !/[$*?[\]{}`]/.test(servicio); }
    const pegado = /^-s(.+)$/.exec(t[i]);
    if (pegado) { servicio = pegado[1]; servicioLiteral = !/[$*?[\]{}`]/.test(servicio); }
  }
  if (CAMBIA.has(sub)) {
    if (servicio === null || !servicioLiteral) return `ese comando cambia una entrada del Llavero y no puedo ver cuál (\`security ${sub}\`).`;
    return servicio.startsWith('tycon-prod-') ? `ese comando cambia la entrada de producción «${servicio}» del Llavero.` : null;
  }
  // LEE: la excepción es un filtro de servicio LITERAL que no empiece con tycon-prod-.
  // (a) se compara des-entrecomillado — `-s "Claude Code-credentials"` es literal;
  // (b) un `-a` no literal NO invalida la excepción (el uso canónico del equipo es `-a "$USER" -s azure-devops-pat -w`);
  // (c) la excepción vale también cuando no hay -w/-g.
  if (servicio !== null && servicioLiteral && !servicio.startsWith('tycon-prod-')) return null;
  return servicio === null
    ? 'ese comando lee el Llavero sin decir de qué servicio (podría sacar la contraseña de producción).'
    : `ese comando lee la entrada «${servicio}» del Llavero.`;
}

// Lo que el freno protege de escrituras: el catálogo de cada repo, el índice y la memoria de producción,
// y las carpetas que los contienen. Se reconoce POR COMPONENTE, no por el texto literal: con
// `cd repo/.tycon && printf … > production.json`, un comodín `production-*` o `rm -rf
// ~/.tycon/state` el texto literal no aparecía y la escritura pasaba (revisores,
// 2026-09-15). OJO: NO se protege toda `.tycon-pipeline/` contra escrituras puntuales —el botón de
// pánico del arnés es un archivo del estado que escribe una persona—, sólo estos archivos y el
// borrado o movido de la carpeta entera.
// 🔴 LOS DOS NOMBRES de cada uno (story 8.9, tanda P): el renombre a inglés deja convivir, hasta que todas las máquinas
// autorizadas reinstalen, el catálogo con su nombre viejo en los repos de producto y el índice y la memoria escritos con
// los dos nombres (la copia vieja de /opt lee los viejos). Proteger sólo los nuevos dejaría editar a mano lo que la copia
// vieja usa para decidir. Los viejos salen de acá en el commit que apaga la escritura doble (AC 49).
const CATALOGOS = ['production.json', 'produccion.json'];
// `production-firewall.json`: las reglas de firewall que abrió la puerta. Borrarlo a mano escondería una regla viva.
const ESTADOS = ['production-index.json', 'production-memory.json', 'production-firewall.json'];
const NOMBRES_PROTEGIDOS = [...CATALOGOS, ...ESTADOS];
const CARPETAS_PROTEGIDAS = ['.tycon', '.tycon-pipeline'];
// la carpeta del estado dentro de `.tycon`: cuenta como protegida sólo ahí, no cualquier `state`
const CARPETA_DE_ESTADO = 'state';
// los dos nombres (`production…`, `produccion…`) y nada más: `product*` es un comodín cualquiera, y frenarlo en un
// freno sin escape es cómo muere un control (pase adversarial de la tanda P, 2026-09-30)
const NOMBRA_PRODUCCION = /^(?:production|produccion)/i;
/**
 * ¿El comodín deletrea `production`/`produccion` en sus diez primeras letras? Cada letra puede venir escrita, como `?`
 * o como una clase (`[p]roduction`, `produc[ct]ion`, `p?oduction`): el shell las expande y casan con el nombre
 * protegido, y el texto crudo no empieza con production. Un `*` antes de completar la palabra corta el deletreo
 * (`product*`, `*-index.json`): eso es un comodín cualquiera, como en NOMBRA_PRODUCCION. Diez `?` solos tampoco
 * deletrean nada (`??????????.json`). Las mismas reglas de lectura que `patternToRegExp`.
 */
function deletreaProduccion(sp, pat) {
  const p = String(pat);
  let k = 0; let letras = 0; let escrito = false;
  while (letras < 10 && k < p.length) {
    const c = p[k];
    if (c === '*') return false;
    if (c !== '?') escrito = true;
    if (c === '\\' && k + 1 < p.length) k += 2;
    else if (c === '[' && sp.globClassEnd(p, k) > 0) k = sp.globClassEnd(p, k) + 1;
    else k += 1;
    letras++;
  }
  if (letras < 10 || !escrito) return false;
  let re; try { re = sp.patternToRegExp(p.slice(0, k), { nocase: true }); } catch { return true; }
  return re.test('production') || re.test('produccion');
}
// La mención ENTERA de un nombre protegido dentro de un argumento que no es una ruta: el programa de `python3 -c`,
// `node -e`, `perl -e` (`os.remove('…/production-memory.json')`). Era la red del texto crudo sobre el segmento entero;
// ahora es por palabra y con borde de nombre: `production-index.json0` (L3) es OTRO archivo y no se frena.
const MENCION_PROTEGIDA = /(?<![\w-])(?:\.tycon\/(?:production|produccion)\.json|production-(?:index|memory|firewall)\.json)(?![\w.-])/i;

// 🔴 Lista blanca de LECTORES, no lista negra de escritores (pase adversarial 2026-09-15). Y sin
// `sort` (`-o` escribe), `uniq` (`uniq a b` escribe en b) ni `find` (`-delete`, `-exec`): esos tres
// estaban en la lista y escribían (revisores).
// `echo`, `printf` y `print` (story 8.14, AC 16): nombrar un archivo no lo escribe (FP1). Entraron DESPUÉS de que
// `echo … | xargs rm` (X3) frenara por `xargs` y `rm "$(echo …)"` (X8) por la sustitución: antes frenaban por casualidad,
// porque el `echo` se juzgaba como escritura. Lo que el `echo` redirige a un archivo protegido sigue frenando (AC 11).
// `basename` y `dirname` (revisión de la tanda A, T30): ni abren el archivo, sólo recortan el texto del nombre.
// `[`, `[[` y `test` sólo PREGUNTAN; `gzcat`, `zcat`, `bzcat`, `xzcat` y `zless` sólo leen (medición T30 de la tanda A,
// segunda corrida: 7 frenos falsos nuevos, uno en measure-guard con `[ -n "$f" ]`). Lo que redirigen sigue juzgándose.
// Las sumas de control (`cksum`, `sum`, `md5sum`, `sha*sum`, `b2sum`) sólo leen, también con `-c`: ninguna opción suya
// escribe (`find … -exec cksum {} \;` frenaba como escritura).
const LECTORES = new Set(['cat', 'bat', 'less', 'more', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'jq', 'wc', 'stat', 'ls', 'file', 'diff', 'cmp', 'md5', 'shasum', 'awk', 'cut', 'column', 'open', 'code', 'man', 'echo', 'printf', 'print', 'basename', 'dirname',
  '[', '[[', 'test', 'gzcat', 'zcat', 'bzcat', 'xzcat', 'zless',
  'cksum', 'sum', 'md5sum', 'sha1sum', 'sha224sum', 'sha256sum', 'sha384sum', 'sha512sum', 'b2sum']);
// Intérpretes que corren un PROGRAMA: lo que reciben como argumento es dato del programa (ver `juzgarPalabra`). Los
// shells no entran: lo que corren se lee como shell y se juzga entero.
const INTERPRETE_DE_PROGRAMA = /^(?:python(?:\d+(?:\.\d+)*)?|node|perl|ruby|php)$/;
// Los intérpretes cuyo programa en línea se lee para ver si sólo lee lo que nombra (python y node); y lo que en su texto
// puede escribir, borrar, mover o correr otra cosa. La duda frena: cualquiera de estas palabras alcanza.
const LEE_SIN_ESCRIBIR = /^(?:python(?:\d+(?:\.\d+)*)?|node)$/;
const ESCRIBE_EN_UN_PROGRAMA = new RegExp([
  String.raw`\bopen\s*\((?:[^()]|\([^()]*\))*?,\s*(?:mode\s*=\s*)?[rbt]*['"][^'"]*[wax+]`,
  String.raw`write|append|\bdump\b|unlink|remove|rename|replace|rmtree|rmdir|\brm\w*\s*\(|truncate|shutil|copy|move|chmod|chown|link`,
  String.raw`\bsystem\b|popen|subprocess|\bexec|spawn|\beval\b|child_process|\bimport\s*\(|__import__|\bFunction\s*\(|vm\.|>`,
].join('|'), 'i');
// Los programas a los que lo que les pasa xargs les puede llegar como programa: los intérpretes de arriba, los que el resto
// del freno no conoce y los que corren uno (`npx tsx`, `uv run python`). Es una lista aparte a propósito:
// INTERPRETE_DE_PROGRAMA también afloja (en juzgarPalabra, lo que un intérprete recibe sin resolver es un dato), y esta
// sólo aprieta. Los shells los juzga la regla de shell.
// Los envoltorios de GNU parallel (T-1497): `sem` es `parallel --semaphore`; `env_parallel` (también con el shell en el
// nombre: `env_parallel.bash`) es parallel con el entorno del shell; `parset` y `env_parset` llevan delante el nombre de
// la variable que recibe las salidas. Lo que el freno lee de parallel se lee también de ellos.
const NOMBRES_DE_PARALLEL = 'parallel|sem|env_parallel(?:\\.[a-z]+)?|(?:env_)?parset(?:\\.[a-z]+)?';
const ENVOLTORIO_DE_PARALLEL = /^(?:sem|env_parallel(?:\.[a-z]+)?|(?:env_)?parset(?:\.[a-z]+)?)$/;
const esParallel = (nombre) => nombre === 'parallel' || ENVOLTORIO_DE_PARALLEL.test(nombre);
/**
 * Las palabras de un `parset` sin el nombre de su variable: la primera que no es una opción ni el valor de una opción de
 * parallel que lo lleva aparte (`parset -j 4 salida …`). Las de los demás, tal cual.
 */
function sinVariableDeParset(nombre, palabras, leer = String) {
  if (!/parset/.test(nombre)) return palabras;
  let k = 0;
  for (; k < palabras.length; k++) {
    const w = leer(palabras[k]);
    if (!/^-/.test(w)) break;
    if (parallelConValor(w)) k++;
  }
  return k >= palabras.length ? palabras : [...palabras.slice(0, k), ...palabras.slice(k + 1)];
}
const POR_XARGS = ['python(?:\\d+(?:\\.\\d+)*)?', 'node', 'perl', 'ruby', 'php', 'bun', 'bunx', 'deno', 'awk', 'gawk', 'mawk', 'nawk',
  'osascript', 'tsx', 'ts-node', 'lua', 'luajit', 'rscript', 'pwsh', 'powershell', 'tclsh', 'julia', 'ipython', 'irb', 'nodejs',
  'pypy\\d*', 'npx', 'pnpx', 'npm', 'pnpm', 'yarn', 'uv', 'uvx', 'poetry', 'pipenv', 'pipx', 'pyenv', 'mise', 'conda'];
const INTERPRETE_POR_XARGS = new RegExp(`^(?:${POR_XARGS.join('|')})$`, 'i');
// un `xargs` o un `parallel` con uno de esos programas después, en cualquier parte del comando (también dentro de un
// `bash -c '…'` o de una función)
const XARGS_CON_INTERPRETE = new RegExp(`(?<![\\w.-])(g?xargs|${NOMBRES_DE_PARALLEL})(?![\\w.-])[\\s\\S]*?(?<![\\w-])(?:${POR_XARGS.join('|')})(?![\\w.-])`, 'i');
// `sed` sin `-i`/`-I`/`--in-place` sólo LEE sus archivos; su programa (`-e`, `--expression`, o el primer argumento) sí se
// juzga: `sed -n 'w <archivo>'` escribe (revisión de la tanda A, T30: freno falso con `sed` sobre una variable del `for`).
const SED_EN_SITIO = /^(?:-[^-]*[iI]|--in-place(?:=|$))/;
const GIT_LEE = new Set(['diff', 'show', 'status', 'log', 'ls-files', 'blame', 'grep', 'add']);
// la carpeta entera cuenta sólo para quien la BORRA o la MUEVE; crearla o listarla es trabajo normal — medido:
// `mkdir -p .tycon` estaba entre los falsos positivos reales
const BORRAN_O_MUEVEN = new Set(['rm', 'rmdir', 'mv', 'cp', 'ln', 'rsync', 'trash', 'unlink', 'shred', 'chmod', 'chown', 'chflags']);
// la carpeta del estado se pierde si se la borra o se la mueve; copiarla (`cp -r ~/.tycon/state /tmp/x`) sólo la lee
const QUITAN_LA_CARPETA = new Set(['rm', 'rmdir', 'mv', 'trash', 'unlink', 'shred']);
const CAMBIAN_CARPETA = new Set(['cd', 'pushd', 'chdir', 'popd']);
// Lo que va antes del programa de verdad, con las banderas que llevan argumento (`sudo -u x`, `nice -n 5`).
// `stdbuf`, `caffeinate`, `arch`, `ionice`, `setsid` y `unbuffer` escondían a `xargs` y a `find` (pase adversarial de la
// 8.14 A, #21): `ls … | stdbuf -oL xargs rm` no se leía como xargs.
const PREFIJOS_DE_PROGRAMA = {
  sudo: /^-[ugChpDrRtUT]$/, doas: /^-[uC]$/, nice: /^-n$/, env: /^-[uSCP]$/, timeout: /^-[sk]$/, exec: /^-a$/,
  nohup: null, time: null, command: null, builtin: null, noglob: null, nocorrect: null,
  stdbuf: /^-[ioe]$/, caffeinate: /^-[tw]$/, arch: /^-(?:arch|d|e)$/, ionice: /^-[cnp]$/, setsid: null, unbuffer: null,
  // el `timeout` de GNU con el nombre de Homebrew, y el que conecta la terminal de Git para Windows (T-1888)
  gtimeout: /^-[sk]$/, winpty: null,
};
Object.setPrototypeOf(PREFIJOS_DE_PROGRAMA, null);
// Los shells: lo que corren con `-c` (sola o junta: `-lc`, `-euo pipefail -c`), un `<(…)` como guion o su entrada
// estándar se lee como shell, en el punto en que corre (pase adversarial de la 8.14 A, #1, #8, #9, #40).
const SHELLS = new Set(['sh', 'bash', 'zsh', 'ksh', 'dash']);
const HEREDOC_MARK = '__HEREDOC__';                 // lo que deja `sinHeredocs` en la línea del `<<`
const FIND_PATRON = new Set(['-name', '-iname', '-path', '-ipath', '-wholename', '-iwholename', '-lname', '-ilname']);
const FIND_ESCRIBE_ARCHIVO = new Set(['-fprint', '-fprint0', '-fprintf', '-fls']);
// cuántas subcarpetas revisa `find` buscando un repo (una con `.tycon/`) en la carpeta de arranque; con más, es indecidible.
// Era 300 y con más se daba por «fuera de alcance» en silencio; 300 no alcanza ni para el /tmp de una Mac en uso (~1.600
// subcarpetas medidas el 2026-10-03), y 5.000 `stat` cuestan decenas de milisegundos con el reloj mirado cada 256.
const MAX_HIJOS_FIND = 5000;
// Las opciones largas de GNU xargs: `true`, lleva su argumento aparte; `false`, sólo pegado con `=` o ninguno. getopt
// acepta una abreviada mientras no sea ambigua (`--max-a 1`).
const XARGS_LARGAS = {
  'arg-file': true, delimiter: true, 'max-args': true, 'max-chars': true, 'max-procs': true, 'process-slot-var': true,
  eof: false, 'max-lines': false, replace: false, null: false, 'no-run-if-empty': false, interactive: false, 'open-tty': false,
  verbose: false, 'show-limits': false, exit: false, help: false, version: false,
};
Object.setPrototypeOf(XARGS_LARGAS, null);
const XARGS_CON_ARGUMENTO =/^-(?:[LnPsEeRSda]|-(?:max-args|max-procs|max-lines|delimiter|arg-file|eof|max-chars))$/;
const escPatron = (s) => String(s).replace(/[\\*?[\]~]/g, '\\$&');

// Las opciones de GNU parallel que llevan su valor en la palabra siguiente: las cortas por su letra y las largas sin los
// dos guiones delante. Las demás que el freno conoce no llevan valor (o sólo pegado: `-i{}`, la larga con `=`); una que no
// conoce puede llevarlo o no, y se leen las dos formas.
const PARALLEL_CORTAS_CON_VALOR = new Set([...'aCdEIjPLnNSsJ']);
const PARALLEL_CORTAS_SIN_VALOR = new Set([...'0gkmqrtuvxXMZlei']);
const PARALLEL_LARGAS_CON_VALOR = new Set(['arg-file', 'arg-file-sep', 'arg-sep', 'basefile', 'bf', 'block', 'block-size',
  'colsep', 'compress-program', 'decompress-program', 'delay', 'delimiter', 'env', 'extensionreplace', 'er', 'filter',
  'group-by', 'header', 'halt', 'halt-on-error', 'id', 'jobs', 'joblog', 'limit', 'load', 'match', 'max-args', 'max-chars',
  'max-procs', 'memfree', 'memsuspend', 'nice', 'profile', 'recend', 'recstart', 'results', 'res', 'retries', 'return',
  'rpl', 'seqreplace', 'semaphorename', 'sqlandworker', 'sqlmaster', 'sqlworker', 'ssh', 'sshdelay', 'ssh-delay',
  'sshlogin', 'sshloginfile', 'slf', 'tag-string', 'tagstring', 'template', 'tmpl', 'termseq', 'timeout', 'tmpdir',
  'transferfile', 'tf', 'trc', 'trim', 'wd', 'workdir']);
const PARALLEL_LARGAS_SIN_VALOR = new Set(['null', 'group', 'ungroup', 'keep-order', 'quote', 'no-run-if-empty', 'verbose',
  'dry-run', 'tag', 'eta', 'progress', 'bar', 'line-buffer', 'lb', 'pipe', 'pipepart', 'cat', 'fifo', 'fg', 'bg',
  'semaphore', 'sem', 'shuf', 'xapply', 'link', 'plus', 'files', 'files0', 'csv', 'tee', 'nonall', 'onall', 'will-cite',
  'no-notice', 'skip-first-line', 'retry-failed', 'resume', 'resume-failed', 'ctag', 'cr', 'exit', 'embed']);
const parallelConValor = (w) => (/^--/.test(w) ? PARALLEL_LARGAS_CON_VALOR.has(w.slice(2)) : /^-.$/.test(w) && PARALLEL_CORTAS_CON_VALOR.has(w[1]));
const parallelSinValor = (w) => (/^--/.test(w) ? PARALLEL_LARGAS_SIN_VALOR.has(w.slice(2)) : /^-.$/.test(w) && PARALLEL_CORTAS_SIN_VALOR.has(w[1]));
/**
 * La opción de `parallel` que pega los datos al comando (`-I%`, `-J%`, `-i`, `--replace=%`, también abreviada: `--re=%`,
 * y junto a otras letras: `-kI%`, `-0I%`). Reconoce al menos lo que reconoce `juzgarXargs`, y ante la duda cuenta como
 * marca: con ella el `parallel` se juzga además como siempre.
 */
const esMarcaDeDatos = (o) => /^-[^-]*[IJi]/.test(o) || (() => { const m = /^--([a-z]+)(?:=|$)/.exec(o); return !!m && 'replace'.startsWith(m[1]); })();
const SEPARADOR_DE_PARALLEL = /^(?::::+\+?|::::\+?)$/;
// los reemplazos de `parallel` que el freno sabe calcular: el dato, su columna, y sin extensión, sin carpeta o sólo la carpeta
const REEMPLAZO_CONOCIDO = /^(\d+)?(\.|\/|\/\/|\/\.)?$/;
/**
 * ¿Este `parallel` (`ws`: sus palabras sin comillas) arma sus trabajos con un reemplazo que el freno no sabe calcular? Uno
 * propio escrito en perl (`--rpl`, `{= … =}` en el comando, `--parens` con otros delimitadores) o uno de los que suma
 * `--plus` (`{..}`, `{/txt/json}`): con ellos el nombre que recibe el comando no está escrito ni en el comando ni en el dato.
 */
function conReemplazoPropio(ws) {
  // Se miran todas las palabras, también las de después del separador de datos: el separador puede ser otro (una opción
  // que empieza con `arg`) o el `:::` puede ser el valor de una opción (`--colsep :::`). Un dato que parece una opción
  // cuenta de más, del lado seguro.
  const antes = ws;
  // parallel lee sus opciones largas sin mirar mayúsculas (`--RPL` es `--rpl`)
  const larga = (w) => { const m = /^--([a-z]+)(?:=|$)/i.exec(w); return m ? m[1].toLowerCase() : ''; };
  // el perl del comando puede venir en una palabra o en varias (`{= s/a/b/ =}` sin comillas)
  const junto = antes.join(' ');
  const abre = junto.indexOf('{=');
  if (abre >= 0 && junto.indexOf('=}', abre + 2) >= 0) return true;
  if (antes.some((w) => { const n = larga(w); return n === 'rp' || n === 'rpl' || (n.length >= 2 && 'parens'.startsWith(n)); })) return true;
  // un perfil (`-J`, `--profile`) trae opciones de un archivo que el freno no lee: puede definir un reemplazo
  if (antes.some((w) => /^-[^-]*J/.test(w) || (larga(w).length >= 3 && 'profile'.startsWith(larga(w))))) return true;
  if (!antes.some((w) => { const n = larga(w); return n.length >= 3 && 'plus'.startsWith(n); })) return false;
  // con `--plus`, sólo si el comando usa un reemplazo que no es de los de siempre (`{#}` y `{%}` son números)
  return antes.some((w) => [...w.matchAll(/\{([^{}\s]*)\}/g)].some((m) => !REEMPLAZO_CONOCIDO.test(m[1]) && m[1] !== '#' && m[1] !== '%'));
}
/**
 * Dónde está el comando de un `parallel` (`ws`: sus palabras ya sin comillas, sin el nombre del programa): una o más
 * lecturas `{ ini, fin, quote }`, con `fin` en el primer `:::`/`::::` (lo de después son datos, no el comando). GNU
 * parallel junta las palabras del comando con blancos y se las da a un shell, salvo con `-q`: por eso un comando entero
 * entre comillas (`parallel "bash x.sh {}" ::: a`) es el mismo que suelto (T-1307). Detrás de una opción que el freno no
 * conoce, cada palabra que no es opción es una lectura; el valor de una que conoce (`--colsep ' '`, `-S "a b"`) no es el comando.
 */
function lecturasDeParallel(ws) {
  const fin = (() => { const f = ws.findIndex((w) => SEPARADOR_DE_PARALLEL.test(w)); return f < 0 ? ws.length : f; })();
  let k = 0; let quote = false; let dudosa = -1;
  for (; k < fin; k++) {
    const w = ws[k];
    if (w === '--') { k++; break; }
    if (!/^-./.test(w)) break;
    if (w === '-q' || (/^--/.test(w) && w.slice(2) === 'quote')) { quote = true; continue; }
    if (/^--[^=]+=/.test(w)) continue;
    if (parallelConValor(w)) { k++; continue; }
    if (parallelSinValor(w)) continue;
    // letras juntas (`-kj4`, `-j50%`, `-d,`, `-qk`), como las lee getopt: cada letra sin valor es una opción; la primera
    // que lleva valor se come el resto de la palabra o, si es la última, la palabra siguiente
    if (/^-[^-]/.test(w)) {
      let conocida = true;
      for (let x = 1; x < w.length; x++) {
        const l = w[x];
        if (l === 'q') { quote = true; continue; }
        if (PARALLEL_CORTAS_SIN_VALOR.has(l)) continue;
        if (PARALLEL_CORTAS_CON_VALOR.has(l)) { if (x === w.length - 1) k++; break; }
        conocida = false; break;
      }
      if (!conocida && dudosa < 0) dudosa = k;            // una letra que no conoce: puede llevar valor o no
      continue;
    }
    if (dudosa < 0) dudosa = k;                            // una opción que no conoce: puede llevar valor o no
  }
  const out = [{ ini: Math.min(k, fin), fin, quote }];
  // detrás de una opción que no conoce, cualquier palabra que no es una opción puede ser el comando: se leen todas
  if (dudosa >= 0) {
    for (let j = dudosa + 1; j < fin && out.length < 16; j++) if (!/^-./.test(ws[j]) && j !== out[0].ini) out.push({ ini: j, fin, quote });
  }
  return out;
}
/** El texto de shell que corre cada lectura de un `parallel` (`ws` sin comillas); sin comando, cada dato es un comando. */
function comandosDeParallel(ws) {
  const out = [];
  for (const l of lecturasDeParallel(ws)) {
    const cmd = ws.slice(l.ini, l.fin);
    if (cmd.length) out.push(l.quote ? cmd.map((w) => citarParaShell(w)).join(' ') : cmd.join(' '));
    else for (const d of ws.slice(l.fin + 1)) if (!SEPARADOR_DE_PARALLEL.test(d)) out.push(d);
  }
  return [...new Set(out)].slice(0, 16);
}

/**
 * ¿Este comando (y lo que lleva escondido) ESCRIBE sobre el catálogo, el índice o la memoria de producción?
 *
 * STORY 8.14 (2026-10-03) — EL FRENO LEE LOS NOMBRES COMO EL SHELL. Antes se miraban los tokens tal cual, cortados por
 * un partidor que partía en llaves: `rm -f …/production-{index,memory}.json` llegaba en pedazos y pasaba, y de 119
 * formas medidas del shell 65 no hacían lo que tenían que hacer. Ahora:
 *  - cada palabra se EXPANDE (`expandWord`: llaves, rangos, zsh, `$'…'`, variables y arreglos del propio comando, `~`)
 *    y se juzga cada nombre que sale, sin distinguir mayúsculas (AC 3-9);
 *  - se juzgan TODAS las redirecciones de escritura, leídas del tokenizador (AC 11);
 *  - la carpeta de trabajo arranca en la del payload y la cambian `cd`/`pushd`/`chdir`; `git -C`/`make -C` la fijan
 *    para su segmento; `cd -`, `popd` o un destino sin resolver la dejan desconocida (AC 12);
 *  - `xargs` con un escritor cuenta como escritura sobre lo que nombra cualquier segmento anterior de su tubería;
 *    `find` que borra o ejecuta un escritor baja a las subcarpetas; una sustitución que nombra el alcance, como
 *    argumento de un escritor, cuenta como protegida (AC 13);
 *  - lo que no se puede leer DENTRO del alcance protegido (AC 2) frena con su propio motivo y regla (AC 14, 15);
 *    afuera, «no sé» no frena: es lo que mantiene los 4.000 comandos reales de measure-guard en 0.
 * Lo que no se intenta: ejecutar nada, ni leer un nombre que un programa calcula sin que su texto esté a la vista.
 * Los comodines siguen la regla medida de 2026-09-18 (313 frenos falsos → 0): un comodín cuenta sólo en la RAÍZ de
 * `.tycon-pipeline/` o de `.tycon/`, o si el nombre empieza con `production`/`produccion`.
 * Lo que corre como shell adentro del comando (`eval`, `bash -c` con cualquier forma de banderas, un `<(…)` como guion, el
 * texto que `echo`/`printf` le pasan a un shell, un `<<<` o un heredoc a un shell, una sustitución como palabra de comando)
 * se lee como shell EN EL PUNTO EN QUE CORRE, con la carpeta de ese momento y las variables del comando (pase adversarial
 * de la 8.14 A: #1, #8, #9, #14, #40).
 * @param {string} cmd el comando entero
 * @returns {{motivo:string, indecidible:boolean}|null}
 */
function escrituraProtegida(cmd, payload) {
  const path = require('path'); const os = require('os'); const fs = require('fs');
  const sp = require(path.join(__dirname, '..', 'lib', 'shell-parse.js'));
  // En Windows las rutas se leen con `/` (`C:/Users/x`), como las escribe quien corre el comando en el bash de Git, y una
  // ruta que empieza con la letra del disco es absoluta: si no, `C:/x` se pegaba detrás de la carpeta de trabajo y una
  // carpeta de trabajo con `\` no se partía por carpetas (T-1136)
  const WIN = process.platform === 'win32';
  const conBarras = (p) => (WIN && typeof p === 'string' ? p.split('\\').join('/') : p);
  const esAbsoluta = (p) => p.startsWith('/') || (WIN && /^[A-Za-z]:\//.test(p));
  const sinUnidad = (p) => (WIN ? String(p).replace(/^[A-Za-z]:(?=\/)/, '') : String(p));
  const bajo = (p, raiz) => (WIN ? p.toLowerCase().startsWith(raiz.toLowerCase()) : p.startsWith(raiz));
  // en el patrón de una palabra, una `\` escrita es `\\`. En Windows ningún nombre de archivo lleva `\`: es siempre un
  // separador, también mezclada con `/` (`"$HOME\.tycon\x"`, `'.tycon\x'`). La forma `/c/x` del bash de Git es la
  // unidad C:. La raíz de una unidad se escribe `C:/` (path.posix.normalize la deja así)
  const deWindows = (p) => (WIN ? String(p).replace(/\\\\/g, '/').replace(/^\/([A-Za-z])(?=\/|$)/, '$1:/') : p);
  const home = conBarras(path.resolve(process.env.HOME || os.homedir()));
  const tyconHome = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
  const raizPipeline = conBarras(tyconHome.legacyStateDir(home));
  // donde viven el índice y la memoria: la carpeta del estado de hoy y la vieja del pipeline
  const carpetasDelEstado = [...new Set([raizPipeline, ...tyconHome.stateDirs(home).map(conBarras)])];
  // el presupuesto es GLOBAL: todas las palabras de todos los textos del comando (AC 15)
  // `substitutionsOf`: el texto de las sustituciones de las que salió el valor de cada variable (`F=$(…)`): el AC 13c vale también
  // cuando la sustitución llega por una variable (pase adversarial de la 8.14 A, #5)
  const ctx = { vars: {}, arrays: {}, env: { HOME: home }, home, budget: new sp.ExpansionBudget(), expired: vencido, substitutionsOf: {}, readonlyVars: new Set() };

  const pal = (raw) => desescapar(sp.tokens(String(raw)).join(' '));
  const progDe = (raw) => (raw === undefined ? '' : basename(pal(raw)).toLowerCase());
  const conHome = (p) => (p === '~' || p.startsWith('~/') ? escPatron(home) + p.slice(1) : p);
  const mostrar = (p) => {
    let s = sp.patternToLiteral(p);
    if (s === home || s.startsWith(home + '/')) s = '~' + s.slice(home.length);
    return s;
  };
  const corto = (s) => { const t = String(s).replace(/\s+/g, ' '); return t.length > 160 ? `${t.slice(0, 157)}…` : t; };
  // con el reloj vencido: ¿ya se le dio al comando su resto de expansiones?, y cuántas
  let conResto = false;
  const RESTO_SIN_RELOJ = 64;
  const expandir = (raw, opts) => {
    // el reloj se mira dentro del bucle: vencido, le quedan `RESTO_SIN_RELOJ` expansiones a todo el comando (un `$HOME` o
    // un `$1` de un comando corto se leen enteros igual), y lo que no entra se lee grueso. Una palabra que grueso no se
    // sabe qué nombra (`$A$B`) quedó sin leer: el freno no deja pasar el comando (`quedoSinJuzgar`)
    if (!conResto && vencido()) {
      conResto = true;
      ctx.budget.limit = Math.min(ctx.budget.limit, ctx.budget.used + RESTO_SIN_RELOJ);
      // el presupuesto que queda ya es chico: el lector no corta por el reloj lo que el presupuesto deja leer
      ctx.expired = null;
    }
    const r = sp.expandWord(raw, ctx, opts);
    // también si el reloj venció en medio de esta palabra: el lector la cortó por el reloj antes de darle el resto
    if (r && r.exhausted && r.unknown && (conResto || vencido())) sinJuzgar(`una palabra que sólo se lee con los valores de sus variables («${corto(raw)}»)`);
    if (!seRindio && r && r.exhausted) seRindio = 'se agotó su presupuesto de expansiones';
    // un corchete con una llave adentro (`z[x{a],/a]}`): el lector cierra primero el corchete y bash abre primero la
    // llave, así que la profundidad de la ruta que lee puede no ser la del shell
    if (!seRindio && llaveEnCorchete(String(raw))) seRindio = 'leyó un corchete con una llave adentro, que bash lee al revés';
    return r;
  };
  const existeCarpeta = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

  /**
   * ¿Este patrón puede casar con un nombre que empieza con punto? En el shell (sin dotglob/globdots) el punto del
   * principio se escribe: `*-*`, `?tycon` o `[.]tycon` NO casan con `.tycon-pipeline` (revisión de la tanda A, T30: dos
   * frenos falsos sobre `…/*-*` y `$A-$B`). Con esas opciones prendidas el comando ya es indecidible (AC 6).
   */
  const puedeSerOculto = (p) => p[0] === '.' || (p[0] === '\\' && p[1] === '.');
  /** ¿Este componente de carpeta (un patrón) es `nombre`? Un comodín cuenta sólo si trae texto escrito (`.tyc*`, AC 10). */
  const componenteEs = (comp, nombre) => {
    if (sp.patternIsLiteral(comp)) return sp.patternToLiteral(comp).toLowerCase() === nombre;
    // `*` solo —lo que deja una variable sin resolver— no es la raíz de una carpeta protegida (AC 2): `rm -rf "$TMP"/*`
    // sin cambiar antes los corchetes por una letra: eso no cambia si queda algo que no sea `*` o `?` (el corchete ya lo
    // es), y con muchos `[` sin cerrar crecía con el cuadrado del largo
    if (!/[^*?]/.test(sp.patternToLiteral(comp))) return false;
    if (nombre.startsWith('.') && !puedeSerOculto(comp)) return false;
    // en una carpeta, `?` cuenta como «puede faltar o ser cualquiera»: `.tycon?/` se trata como `.tycon/` (AC 10, T18)
    let flojo = '';
    for (let i = 0; i < comp.length; i++) { if (comp[i] === '\\') { flojo += comp.slice(i, i + 2); i++; } else flojo += comp[i] === '?' ? '*' : comp[i]; }
    try { return sp.patternToRegExp(flojo, { nocase: true }).test(nombre); } catch { return false; }
  };
  const unir = (cwd, p0) => {
    const p = deWindows(p0);
    if (esAbsoluta(p)) return path.posix.normalize(p);
    if (cwd === null) return null;
    return path.posix.normalize(`${sp.sinBarrasFinales(cwd)}/${p}`);
  };
  /** Un nombre (patrón) en su carpeta: la carpeta sale de la ruta o de la carpeta de trabajo (AC 2, 12). */
  const partir = (p, cwd) => {
    let s = deWindows(p); let dirDesconocida = false;
    if (!esAbsoluta(s)) {
      if (cwd !== null) s = `${sp.sinBarrasFinales(cwd)}/${s}`;
      else if (!sp.sinBarrasFinales(s).includes('/')) dirDesconocida = true;
    }
    s = path.posix.normalize(s);
    if (s.length > 1) s = sp.sinBarrasFinales(s);
    const k = s.lastIndexOf('/');
    const base = k >= 0 ? s.slice(k + 1) : s;
    const dir = k > 0 ? s.slice(0, k) : (k === 0 ? '/' : '');
    const comps = dir.split('/').filter(Boolean);
    const ultima = comps.length ? comps[comps.length - 1] : null;
    return {
      ruta: s, base, dir, dirDesconocida,
      enRaizTycon: ultima !== null && componenteEs(ultima, '.tycon'),
      enRaizPipeline: ultima !== null && componenteEs(ultima, '.tycon-pipeline'),
      enEstado: comps.length >= 2 && componenteEs(ultima, CARPETA_DE_ESTADO) && componenteEs(comps[comps.length - 2], '.tycon'),
    };
  };
  /**
   * ¿El nombre cae en una casa de prueba? Una ruta escrita entera, dentro de la carpeta temporal del sistema, fuera de la
   * casa, y cuya `.tycon` o `.tycon-pipeline` no está al lado de un `.git` (no es la de un repo). Ahí no hay producción:
   * un laboratorio que copia a `<casa de prueba>/.tycon/` no escribe el catálogo de nadie. Lo que no se puede mirar
   * (comodines, una variable, la carpeta que no se lee) no es una casa de prueba.
   */
  const realOnada = (r) => { try { return conBarras(fs.realpathSync(r)); } catch { return null; } };
  // en Windows, la temporal de la persona (TEMP), también por su ruta real: puede venir con el nombre corto (`RUNNER~1`)
  const RAICES_TEMPORALES = WIN
    ? [...new Set([conBarras(os.tmpdir()), realOnada(os.tmpdir())].filter(Boolean).map((r) => `${sp.sinBarrasFinales(r)}/`))]
    : ['/tmp/', '/private/tmp/', '/var/folders/', '/private/var/folders/'];
  const casas = [home, realOnada(home)].filter(Boolean);
  /**
   * ¿`ruta` es de la casa? En Windows la temporal vive adentro de la casa (`AppData\Local\Temp`): lo que está en la
   * temporal no es de la casa, salvo que la casa esté a su vez adentro de la temporal (una casa de prueba).
   */
  const enCasa = (ruta) => casas.some((h) => (ruta === h || bajo(ruta, `${h}/`))
    && !RAICES_TEMPORALES.some((r) => bajo(ruta, r) && bajo(r, `${h}/`) && r.length > h.length + 1));
  // Un comando que además crea enlaces, mueve o borra puede cambiar una carpeta del camino por un enlace a un repo o a la
  // casa después de que el freno la miró (`rm -r lab/repo && ln -s <repo> lab/repo && cp … lab/repo/.tycon/…`): con
  // uno así, ni la casa de prueba ni el laboratorio cuentan, y el nombre se juzga como en cualquier otro lado.
  // `cp` con cualquier opción también: `-R` o `-a` copian un enlace como enlace
  const CAMBIA_CARPETAS = /(?:^|[\s;&|(`{!])(?:[^\s/]*\/)*(?:(?:g?ln|g?mv|g?rm|rmdir|unlink|rsync|install|ditto)(?=\s|$|[;&|)])|g?cp\s+-)/;
  const cambiaCarpetas = CAMBIA_CARPETAS.test(String(cmd));
  const enCasaDePrueba = (p, cwd) => {
    if (cambiaCarpetas) return false;
    // `a/../b` se normaliza como texto antes de mirar, y con un enlace en `a` el shell escribe en otro lado
    if (/(^|\/)\.\.(\/|$)/.test(String(p))) return false;
    const i = partir(conHome(p), cwd);
    if (!esAbsoluta(i.ruta) || !sp.patternIsLiteral(i.dir) || !sp.patternIsLiteral(i.base)) return false;
    const ruta = sp.patternToLiteral(i.ruta);
    // sólo una ruta simple: un texto con blancos, comillas o paréntesis es un programa o un mensaje, no un nombre
    if (!/^[\w/.@+-]+$/.test(sinUnidad(ruta)) || !/^[\w/.@+~-]+$/.test(sinUnidad(p))) return false;
    if (!RAICES_TEMPORALES.some((r) => bajo(ruta, r))) return false;
    if (enCasa(ruta)) return false;
    const comps = ruta.split('/');
    const k = comps.findIndex((c) => CARPETAS_PROTEGIDAS.includes(c.toLowerCase()));
    if (k <= 1) return false;
    const duenia = comps.slice(0, k).join('/');
    // la carpeta dueña ya existe y no es un enlace: una que el mismo comando crea podría ser un enlace a un repo
    try { const st = fs.lstatSync(duenia); if (!st.isDirectory() || st.isSymbolicLink()) return false; } catch { return false; }
    // y su ruta real también es de prueba: un enlace más arriba en el camino (en la carpeta temporal, hacia la casa o un
    // repo) la llevaría a otro lado
    let real;
    try { real = conBarras(fs.realpathSync(duenia)); } catch { return false; }
    if (!RAICES_TEMPORALES.some((r) => bajo(`${real}/`, r))) return false;
    if (enCasa(real)) return false;
    try { fs.lstatSync(path.join(real, '.git')); return false; } catch (e) { return e && e.code === 'ENOENT'; }
  };
  /**
   * ¿El nombre cae dentro del laboratorio de un cazador del pase (`hunter-lab.js new`)? Ahí arma su repo de prueba con
   * un catálogo de juguete en `<carpeta temporal>/tycon-lab.<id>/repo/`. Su `repo/` tiene `.git`, así que la regla de la
   * casa de prueba no lo cubre. Cuenta sólo una ruta escrita entera (sin comodines ni variables) dentro de una carpeta
   * `tycon-lab.<id>` hija directa de la carpeta de los laboratorios (`/tmp` donde existe, si no la temporal del sistema,
   * como `hunter-lab.js raizDeLaboratorios`), que es una carpeta propia (no un enlace) con la marca del laboratorio, sin
   * `..` en lo escrito, con todas las carpetas del camino ya hechas y sin enlaces, y con un `repo/` sin remotos. Fuera de
   * esa carpeta, el catálogo sigue frenado. Un comando que además crea enlaces, mueve o borra no cuenta
   * (`CAMBIA_CARPETAS`): el cazador hace eso en un comando aparte.
   */
  const MARCA_DEL_LABORATORIO = '.tycon-lab.json';
  const NOMBRE_DEL_LABORATORIO = /^tycon-lab\.[A-Za-z0-9_-]+$/;
  const raicesDeLaboratorios = [...new Set([os.tmpdir(), realOnada(os.tmpdir()), ...(process.platform !== 'win32' ? ['/tmp', realOnada('/tmp')] : [])]
    .filter(Boolean).map((r) => sp.sinBarrasFinales(r.replace(/\\/g, '/'))))];
  const enLaboratorioDelPase = (p, cwd) => {
    if (cambiaCarpetas) return false;
    // `a/../b` se normaliza como texto antes de mirar, y con un enlace en `a` el shell escribe en otro lado
    if (/(^|\/)\.\.(\/|$)/.test(String(p))) return false;
    const i = partir(conHome(p), cwd);
    if (!esAbsoluta(i.ruta) || !sp.patternIsLiteral(i.dir) || !sp.patternIsLiteral(i.base)) return false;
    const ruta = sp.patternToLiteral(i.ruta);
    if (!/^[\w/.@+-]+$/.test(sinUnidad(ruta)) || !/^[\w/.@+~-]+$/.test(sinUnidad(p))) return false;
    const raiz = raicesDeLaboratorios.find((r) => bajo(ruta, `${r}/`));
    if (!raiz) return false;
    const resto = ruta.slice(raiz.length + 1).split('/');
    if (resto.length < 2 || !NOMBRE_DEL_LABORATORIO.test(resto[0]) || resto.includes('..')) return false;
    const lab = `${raiz}/${resto[0]}`;
    try {
      const st = fs.lstatSync(lab);
      if (!st.isDirectory() || st.isSymbolicLink()) return false;
      if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return false;
      if (!fs.lstatSync(path.join(lab, MARCA_DEL_LABORATORIO)).isFile()) return false;
      if (JSON.parse(fs.readFileSync(path.join(lab, MARCA_DEL_LABORATORIO), 'utf8')).lab !== resto[0]) return false;
    } catch { return false; }
    // ningún enlace en el camino: cada carpeta, desde el laboratorio hasta la del nombre, ya existe y es una carpeta (una
    // que el mismo comando crearía podría ser un enlace); el nombre, si existe, es un archivo
    let camino = lab;
    for (const [k, c] of resto.slice(1).entries()) {
      camino = `${camino}/${c}`;
      const ultimo = k === resto.length - 2;
      try {
        const st = fs.lstatSync(camino);
        if (st.isSymbolicLink() || (ultimo ? st.isDirectory() : !st.isDirectory())) return false;
      } catch (e) { if (!(ultimo && e && e.code === 'ENOENT')) return false; }
    }
    // el repo del laboratorio no tiene remotos (hunter-lab.js rechaza uno con remoto): un repo de verdad no pasa por acá
    try {
      // las secciones de git no distinguen mayúsculas, y un `[include]` puede traer un remoto de otro archivo
      if (/^\s*\[\s*(?:remote|include|includeif)\b/im.test(fs.readFileSync(path.join(lab, 'repo', '.git', 'config'), 'utf8'))) return false;
    } catch (e) { if (!(e && e.code === 'ENOENT')) return false; }
    return true;
  };
  /**
   * El veredicto sobre UN nombre expandido: `archivo` (el catálogo, el índice o la memoria), `carpeta` (una de las dos
   * carpetas protegidas: cuenta para quien borra o mueve), `indecidible` (no se pudo leer y está en alcance), o nada;
   * `alcance` dice si está en alcance protegido (AC 2) y `literal` si no tiene comodines.
   */
  const veredicto = (p, cwd, indecidible) => {
    if (!indecidible && (enCasaDePrueba(p, cwd) || enLaboratorioDelPase(p, cwd))) return null;
    const i = partir(conHome(p), cwd);
    const baseTxt = sp.patternToLiteral(i.base);
    // ningún nombre protegido tiene blancos: un argumento con blancos es un programa o un mensaje, no un nombre
    // (registro real 2026-09-16: «ESCRIBE sobre \nconst fs=require…» sobre un `node -e` que sólo leía)
    if (/\s/.test(baseTxt)) return null;
    const literal = sp.patternIsLiteral(i.base);
    const n = baseTxt.toLowerCase();
    // el nombre dice production escrito, o deletreado con comodines que el shell expande (`[p]roduction-index.json`)
    const nombraProduccion = NOMBRA_PRODUCCION.test(baseTxt) || (!literal && deletreaProduccion(sp, i.base));
    const alcance = i.enRaizTycon || i.enRaizPipeline || nombraProduccion
      || (literal && i.dirDesconocida && CATALOGOS.includes(n));
    const ruta = mostrar(i.ruta);
    // una de las dos carpetas protegidas, si el comodín pudiera casar con ella (sin mirar el punto del principio:
    // con dotglob/globdots/GLOBIGNORE sí casa). Sólo cuenta para quien borra o mueve, como la carpeta literal.
    const carpetaConOpciones = () => {
      if (literal || !/[^*?]/.test(baseTxt)) return false;
      try { const re0 = sp.patternToRegExp(i.base, { nocase: true }); return CARPETAS_PROTEGIDAS.some((c) => re0.test(c)); } catch { return true; }
    };
    if (indecidible) {
      if (alcance) return { tipo: 'indecidible', ruta, alcance, literal };
      return carpetaConOpciones() ? { tipo: 'carpeta-indecidible', ruta, alcance, literal } : null;
    }
    if (literal) {
      if (CARPETAS_PROTEGIDAS.includes(n)) return { tipo: 'carpeta', ruta, alcance, literal };
      // la carpeta del estado (`~/.tycon/state`) guarda los marcadores de todas las corridas: borrarla o moverla es
      // perderlas, igual que con las dos carpetas protegidas
      if (n === CARPETA_DE_ESTADO && i.enRaizTycon) return { tipo: 'carpeta', ruta, alcance, literal, estado: true };
      if (ESTADOS.includes(n)) return { tipo: 'archivo', ruta, alcance, literal };
      // con la carpeta desconocida (`cd -`, `cd "$X"`), el nombre pelado del catálogo cuenta (AC 12)
      if (CATALOGOS.includes(n) && (i.enRaizTycon || i.dirDesconocida)) return { tipo: 'archivo', ruta, alcance, literal };
      return { tipo: null, ruta, alcance, literal };
    }
    // `~/.tycon/state/*` vacía la carpeta entera de una vez: para quien borra, es lo mismo que borrarla
    if (i.enEstado && i.base === '*') return { tipo: 'carpeta', ruta, alcance, literal, estado: true };
    let re; try { re = sp.patternToRegExp(i.base, { nocase: true }); } catch { return alcance ? { tipo: 'archivo', ruta, alcance, literal } : null; }
    // en la carpeta del estado viven el índice, la memoria y las reglas de firewall: ahí todo comodín se compara con ellos,
    // como en la raíz del pipeline (`~/.tycon/state/*-index.json` casa con el índice aunque no diga production)
    const candidatos = new Set([
      ...(i.enRaizTycon ? CATALOGOS : []), ...(i.enRaizPipeline || i.enEstado ? ESTADOS : []),
      ...(nombraProduccion ? NOMBRES_PROTEGIDOS : []),
    ]);
    const hit = [...candidatos].find((c) => re.test(c));
    if (hit) return { tipo: 'archivo', ruta: mostrar(i.dir ? `${i.dir === '/' ? '' : i.dir}/${escPatron(hit)}` : escPatron(hit)), alcance, literal, desde: ruta };
    if (i.enRaizTycon && re.test(CARPETA_DE_ESTADO)) return { tipo: 'carpeta', ruta, alcance, literal, estado: true };
    // sin dotglob, sólo un comodín que empieza con punto puede ser `.tycon`/`.tycon-pipeline` (`.tyc*` sí, `*-*` no)
    if (/[^*?]/.test(baseTxt) && puedeSerOculto(i.base) && CARPETAS_PROTEGIDAS.some((c) => re.test(c))) {
      // El comodín casa con nombres que ya están en la carpeta. Si la carpeta está escrita entera, se deja leer y no tiene
      // adentro ninguna de las dos carpetas protegidas, el comodín no puede alcanzarlas: vaciar `~/Library/Caches/x/.[!.]*`
      // no toca el catálogo. Una carpeta que no existe no tiene nada que casar (como en `alcanceDeFind`). Una carpeta con
      // comodines, desconocida o que no se deja leer sigue frenando.
      if (i.dir && esAbsoluta(i.dir) && sp.patternIsLiteral(i.dir)) {
        const dir = sp.patternToLiteral(i.dir);
        let nombres = null;
        try { nombres = fs.readdirSync(dir).map((x) => x.toLowerCase()); } catch (e) {
          nombres = e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? [] : null;
        }
        if (nombres && !CARPETAS_PROTEGIDAS.some((c) => nombres.includes(c))) return { tipo: null, ruta, alcance, literal };
      }
      return { tipo: 'carpeta', ruta, alcance, literal };
    }
    // `sinNombreProtegido`: el comodín está en alcance sólo porque empieza con «production» (no por su carpeta), y no casa
    // con ningún nombre protegido (`production-*.test.js`). Cada nombre en el que se expande es como el literal que sólo
    // EMPIEZA con production (X7): quien lo lee dentro de una sustitución no nombra el alcance (T-1067)
    // con la carpeta escrita entera: una carpeta con comodines (`~/.tycon/*/…`) o desconocida puede ser la del estado.
    // Desconocida también con barras (`cd "$D" && … ./production-*.bak`): la ruta no llega a empezar con `/`
    const sinNombreProtegido = alcance && !i.enRaizTycon && !i.enRaizPipeline && !i.enEstado && nombraProduccion
      && !i.dirDesconocida && esAbsoluta(i.ruta) && sp.patternIsLiteral(i.dir)
      // sólo con `*` y `?`: una clase (`[[:alpha:]]` no la lee patternToRegExp), unas llaves o una alternativa pueden casar
      // con un nombre protegido sin que la comparación de arriba lo vea
      && !/[[\](){}|]/.test(i.base)
      // ni adentro de un árbol protegido
      && !i.dir.split('/').some((c) => /^\.tycon(?:-pipeline)?$/i.test(c));
    return { tipo: null, ruta, alcance, literal, ...(sinNombreProtegido ? { sinNombreProtegido } : {}) };
  };

  const motivoEscribe = (ruta, raw) => {
    const crudo = corto(raw);
    return crudo === ruta ? `ese comando ESCRIBE sobre ${ruta}.` : `ese comando ESCRIBE sobre ${ruta} (el shell arma ese nombre desde «${crudo}»).`;
  };
  const motivoIndecidible = (raw, razon) => ({
    indecidible: true,
    // 🔴 sin las palabras que `reglaDelMotivo` y `frenar` leen como falla del freno: esto no es una falla (AC 14)
    motivo: `ese comando escribe en una carpeta protegida con un nombre que el freno no sabe leer como el shell: «${corto(raw)}» (${razon || 'una forma que no conoce'}).`,
  });

  // lo que pasa al tope de anidamiento de lo que corre adentro (eval, sh -c, `$(…)`, heredoc a un shell)
  const MAX_NESTING = 6;
  const NESTING_REASON = `más de ${MAX_NESTING} niveles de comandos uno dentro de otro`;
  /**
   * Un texto que el freno NO lee como shell —pasó el tope de anidamiento, o es una subshell que el partidor no cortó y quedó
   * como palabra (`time -p ( … )`, `coproc p ( … )`)—: si alguna de sus palabras está en alcance protegido es indecidible
   * (AC 14) y frena con su regla; si no, pasa. Antes, al tope se devolvía «nada» y pasaba siempre (repaso de fallos
   * silenciosos). Las palabras se sacan gruesas (se corta en blancos, comillas y operadores), por el lado seguro.
   */
  const unreadTextVerdict = (txt, cwd, razon) => {
    // con los cuerpos de las funciones que llama y los valores de ahora de las variables que usan: sin ellos, pasado un tope
    // `rm "$L"` con L del catálogo, o `g` con su cuerpo definido después, no nombran nada protegido
    const leido = [String(txt), ...cuerposQueLlama(txt), ...valoresDeSusVariables(txt)].join('\n');
    const claveDelTexto = `${cwd}\0${leido}`;
    if (!textosSinLeerJuzgados.has(claveDelTexto)) textosSinLeerJuzgados.set(claveDelTexto, nombraAlgoProtegido(leido, cwd));
    return textosSinLeerJuzgados.get(claveDelTexto) ? motivoIndecidible(txt, razon) : null;
  };
  // lo ya juzgado en esta decisión: el juicio de una palabra sin leer depende sólo de ella y de la carpeta. Muchas trampas
  // o topes con los mismos valores no vuelven a juzgar lo mismo (un gancho lento muere, y el comando corre)
  const textosSinLeerJuzgados = new Map();
  const palabrasSinLeerJuzgadas = new Map();
  const nombraAlgoProtegido = (leido, cwd) => {
    for (const frag of new Set(leido.split(/[\s'"\\;|&()<>`]+/))) {
      if (!frag) continue;
      const clave = `${cwd}\0${frag}`;
      if (!palabrasSinLeerJuzgadas.has(clave)) {
        const v = veredicto(frag, cwd, true);
        const base = sp.sinBarrasFinales(frag).split('/').pop().toLowerCase();
        palabrasSinLeerJuzgadas.set(clave, !!((v && v.tipo === 'indecidible') || CARPETAS_PROTEGIDAS.includes(base)));
      }
      if (palabrasSinLeerJuzgadas.get(clave)) return true;
    }
    return false;
  };
  const comoTexto = (v) => (v === null || v === undefined ? [] : typeof v === 'object' ? [JSON.stringify(v)] : [String(v)]);
  const valoresDeSusVariables = (t) => {
    // sin funciones, las del texto; con funciones, también las de los cuerpos que llama (guardadas por cuerpo)
    const nombres = ctx.funciones && ctx.funciones.size ? variablesDelCuerpo(String(t)) : variablesUsedIn(String(t));
    return nombres.flatMap((n) => [
      ...[].concat((ctx.vars || {})[n] || []), ...[].concat((ctx.substitutionsOf || {})[n] || []), ...[].concat((ctx.arrays || {})[n] || []),
    ].flatMap(comoTexto));
  };
  /** ¿Esta palabra cruda es una subshell que el partidor no cortó? (`( rm -f … )`: empieza con `(` y tiene blancos adentro) */
  const isUncutSubshell = (raw) => /^\([\s\S]*\s[\s\S]*\)$/.test(String(raw));

  /**
   * Una palabra que un ESCRITOR recibe como argumento, o el destino de una redirección.
   * `deXargs`: la palabra lleva la marca de `xargs -I` (vale `*`): el nombre llega por la tubería, no de una variable.
   */
  const juzgarPalabra = (raw, cwd, prog, opts, deXargs, sinAlternativas) => {
    // el valor por defecto de `${X:-…}` es uno de los valores posibles (#3): cada lectura se juzga como la palabra misma
    if (!sinAlternativas) {
      for (const alt of parameterDefaultReadings(raw)) { const v = juzgarPalabra(alt, cwd, prog, opts, deXargs, true); if (v) return v; }
    }
    // una subshell que el partidor no cortó, como argumento (`coproc p ( … )`): no es un nombre, es texto sin leer
    if (isUncutSubshell(raw)) return unreadTextVerdict(raw, cwd, 'una subshell que el freno no supo separar del comando');
    const r = expandir(raw, opts);
    // la palabra entera sin resolver que un guion del disco recibe (`node x.js --files "$F"`), con la lista de archivos de
    // git como valor: es un dato del guion, como lo que el guion calcula solo (T-1197; ver `listaDeGit`)
    const datoDelGuion = (t) => !!(opts && opts.datoDeGuion) && r.unknown && r.patterns.every((p) => p === '*') && listaDeGit(t);
    // (AC 13c) una sustitución como argumento: si su texto nombra el alcance, el argumento cuenta como protegido
    for (const t of r.substitutions) {
      if (datoDelGuion(t)) continue;
      const v = nombraAlcance(t, cwd, 1, marcoDe(raw, t));
      if (v && typeof v !== 'string') return v;                                  // pasó el tope de anidamiento, en alcance
      if (v) return { motivo: `ese comando ESCRIBE sobre un nombre que arma una sustitución, y esa sustitución nombra ${v} («${corto(raw)}»).` };
    }
    // …también cuando la sustitución llega por una variable (`F=$(…); rm "$F"`, #5)
    for (const n of variablesUsedIn(raw)) {
      for (const t of (ctx.substitutionsOf[n] || [])) {
        if (datoDelGuion(t)) continue;
        // por una variable, sin la excepción de `basename`: la asignación pudo pegarle texto (`g=x$(…)`) que no se ve acá
        const v = nombraAlcance(t, cwd, 1);
        if (v && typeof v !== 'string') return v;
        if (v) return { motivo: `ese comando ESCRIBE sobre un nombre que sale de la variable ${n}, y la sustitución que le dio su valor nombra ${v} («${corto(raw)}»).` };
      }
    }
    // lo que imprime un `find` de esa sustitución, o el de una tubería que leyó un `read` (`rm $(find . -name …)`, `find … |
    // while read f; do rm "$f"; done`): lo deciden sus reglas, como cuando le llega a xargs (T-1407)
    // …y lo que imprime una función que llama (`rm $(f)` con `f() { echo <ruta>; }`, T-1412)
    for (const t of [...r.substitutions, ...variablesUsedIn(raw).flatMap((n) => ctx.substitutionsOf[n] || [])]) {
      if (datoDelGuion(t)) continue;
      // lo que imprime un `printf` o un `echo` de la sustitución, con sus escapes leídos (`rm $(printf '\x2e…')`)
      for (const seg of sp.segmentos(String(t), { keepSubst: true })) {
        const pp = sp.parseSimpleCommand(seg.texto);
        const i0 = programa(pp.words); const p = progDe(pp.words[i0]);
        if (p !== 'printf' && p !== 'echo') continue;
        for (const impreso of printedText(p, pp.words.slice(i0 + 1)) || []) {
          // cada campo, como si estuviera escrito en su lugar
          for (const campo of camposDe([impreso], (x) => x.split(/[\s\0]+/))) {
            const v = juzgarPalabra(citarParaShell(campo), cwd, prog, opts, deXargs, true);
            if (v) return v;
          }
        }
      }
      const cuerpos = cuerposQueLlama(t);
      for (const c of [t, ...cuerpos]) { const v = findQueLlega(c, cwd, prog); if (v) return v; }
      const vc = nombraAlgunCuerpo(t, cwd, 1);
      if (vc && typeof vc !== 'string') return vc;
      if (vc) return { motivo: `ese comando ESCRIBE sobre un nombre que imprime una función, y esa función nombra ${vc} («${corto(raw)}»).` };
    }
    // Lo que un intérprete recibe de una variable o una sustitución sin resolver es un DATO de su programa, que decide qué
    // abre: el freno no ve más que si el programa lo calculara solo (el límite del AC 17). Sigue frenando un nombre
    // protegido a la vista (literal o comodín que el shell expande), la sustitución que nombra el alcance (arriba) y la
    // mención dentro del programa (abajo). Medido en T30: 5 frenos falsos de 8 eran `python3 - "$F"` en la raíz del pipeline.
    // Sólo la palabra ENTERA sin resolver (`"$F"`, `"$(…)"`): `…/.tycon-pipeline/$X.json` nombra la carpeta y se juzga.
    // (`unknownIsData`: lo mismo para el valor de una asignación de adelante, `TMP=$(mktemp) make`: no es un nombre)
    const datoDeUnPrograma = (INTERPRETE_DE_PROGRAMA.test(prog) || !!(opts && opts.unknownIsData)) && r.unknown && r.patterns.every((p) => p === '*');
    for (const p of (datoDeUnPrograma ? [] : r.patterns)) {
      if (p === '') continue;                              // `rm -f ""` no nombra la carpeta de trabajo (#30)
      const v = veredicto(p, cwd, r.undecidable);
      if (!v || !v.tipo) continue;
      if (v.tipo === 'indecidible') return motivoIndecidible(raw, r.reason);
      // un nombre que sale de una variable o una sustitución sin resolver (`rm "$X"` en la raíz del pipeline): el shell NO
      // arma «production-index.json» desde «"$X"»; es lo que no se puede leer dentro del alcance (AC 14), y se dice así
      if (v.tipo === 'archivo' && r.unknown && !v.literal && !deXargs) return motivoIndecidible(raw, r.reason || 'una variable o una sustitución que el freno no puede resolver');
      if (v.tipo === 'archivo') return { motivo: motivoEscribe(v.ruta, raw) };
      if (v.tipo === 'carpeta' && (v.estado ? QUITAN_LA_CARPETA : BORRAN_O_MUEVEN).has(prog)) return { motivo: `ese comando ESCRIBE sobre ${v.ruta}.` };
      if (v.tipo === 'carpeta-indecidible' && BORRAN_O_MUEVEN.has(prog)) return motivoIndecidible(raw, r.reason);
    }
    // una variable o una sustitución sin resolver pegada a un nombre protegido (`rm -rf ${P}.tycon`): vacía, el shell
    // arma `.tycon`; terminada en barra, `<algo>/.tycon`. Como comodín (`*.tycon`) no podía ser una carpeta que empieza
    // con punto, y pasaba (T-1756). Cuenta lo que esas lecturas nombran, como si estuviera escrito así
    for (const p of (datoDeUnPrograma ? [] : r.unknownReadings || [])) {
      if (p === '') continue;
      const v = veredicto(p, cwd, r.undecidable);
      if (!v || !v.tipo) continue;
      const protegido = v.tipo === 'archivo' || v.tipo === 'indecidible'
        || ((v.tipo === 'carpeta' || v.tipo === 'carpeta-indecidible') && (v.estado ? QUITAN_LA_CARPETA : BORRAN_O_MUEVEN).has(prog));
      if (protegido) return motivoIndecidible(raw, `una variable o una sustitución sin resolver que, vacía o terminada en barra, deja ${v.ruta}`);
    }
    for (const p of r.patterns) {
      if (enCasaDePrueba(p, cwd) || enLaboratorioDelPase(p, cwd)) continue;
      const texto = sp.patternToLiteral(p);
      const m = MENCION_PROTEGIDA.exec(texto);
      // el programa de python o node que sólo lee lo que nombra (sin abrir para escribir, borrar, mover ni correr otra
      // cosa) no escribe: leer el índice no lo cambia
      if (m && /\s/.test(texto) && LEE_SIN_ESCRIBIR.test(prog) && !ESCRIBE_EN_UN_PROGRAMA.test(texto)) continue;
      if (m) return { motivo: `ese comando ESCRIBE sobre ${m[0]} (lo nombra dentro de «${corto(raw)}»).` };
    }
    return null;
  };
  /**
   * Los cuerpos de las funciones conocidas que llama un texto de comando (`$(f)`): lo que imprime sale de ahí (T-1412).
   * También las que llaman esos cuerpos, a cualquier profundidad y dentro de sus sustituciones
   * (`g(){ echo <ruta>; }; f(){ g; }; rm $(f)`, `f(){ echo $(g); }`): cada función entra una vez, así que una que se
   * llama a sí misma no da vueltas.
   */
  const cuerposQueLlama = (t) => {
    if (!ctx.funciones || !ctx.funciones.size) return [];
    // por conjunto de funciones (cada texto de shell arma el suyo y no lo cambia después) y por texto
    let porTexto = cuerposYaCalculados.get(ctx.funciones);
    if (!porTexto) { porTexto = new Map(); cuerposYaCalculados.set(ctx.funciones, porTexto); }
    const clave = String(t);
    if (!porTexto.has(clave)) porTexto.set(clave, cuerposDeLlamadas(t));
    return porTexto.get(clave);
  };
  const cuerposYaCalculados = new WeakMap();
  const cuerposDeLlamadas = (t) => {
    const out = []; const vistas = new Set();
    const pendientes = [String(t)];
    while (pendientes.length) {
      for (const seg of sp.segmentos(pendientes.shift(), { keepSubst: true })) {
        pendientes.push(...sp.substitutions(seg.texto));
        const pp = sp.parseSimpleCommand(seg.texto);
        const p = progDe(pp.words[programa(pp.words)]);
        if (!p || vistas.has(p) || !ctx.funciones.has(p)) continue;
        vistas.add(p);
        out.push(ctx.funciones.get(p));
        pendientes.push(String(ctx.funciones.get(p)));
      }
    }
    return [...new Set(out)];
  };
  /**
   * ¿Alguna función que llama el texto nombra el alcance? Cada cuerpo se lee con el estado de su llamada (la carpeta y las
   * variables que usan él y las funciones que llama: `f() { L=<ruta>; echo $(g); L=otra; }` lee `g` con `L=<ruta>`), y
   * una lectura con la misma carpeta y el mismo estado se guarda por consulta. Sin eso, cada nivel volvía a leer todos
   * los cuerpos y el costo crecía como una potencia del largo de la cadena (`h0() { echo <(h1) <(h1); }`…): el freno se
   * pasaba de su tiempo. Un cuerpo que se está leyendo no se vuelve a leer desde adentro (un ciclo), y pasadas 512
   * lecturas en una consulta, los cuerpos se juzgan como un texto sin leer.
   */
  let lecturasDeCuerpos = null;
  const variablesDeCuerpos = new WeakMap();
  const variablesDelCuerpo = (c) => {
    let porCuerpo = variablesDeCuerpos.get(ctx.funciones);
    if (!porCuerpo) { porCuerpo = new Map(); variablesDeCuerpos.set(ctx.funciones, porCuerpo); }
    if (!porCuerpo.has(c)) porCuerpo.set(c, [...new Set([c, ...cuerposQueLlama(c)].flatMap((x) => variablesUsedIn(String(x))))]);
    return porCuerpo.get(c);
  };
  // `$(f)`, `<(f)` y una tubería corren la función en una subshell: lo que asigna su cuerpo no queda en el shell de afuera
  // (`f() { L=x; }; L=<ruta>; rm $(f) $L` borra la ruta)
  const copiaDe = (o) => (o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v.slice() : v])) : o);
  const enSubshell = (leer) => {
    const antes = { vars: copiaDe(ctx.vars), arrays: copiaDe(ctx.arrays), subs: copiaDe(ctx.substitutionsOf), rama: ctx.branchDepth, reemplazadas: ctx.replaced };
    try { return leer(); } finally {
      ctx.vars = antes.vars; ctx.arrays = antes.arrays; ctx.substitutionsOf = antes.subs;
      ctx.branchDepth = antes.rama; ctx.replaced = antes.reemplazadas;
    }
  };
  const nombraAlgunCuerpo = (t, cwd, prof) => {
    const propio = lecturasDeCuerpos === null;
    // el presupuesto de expansiones es de todo el comando: lo que gastan los cuerpos (que tienen su propio tope de tiempo)
    // se le devuelve al salir, para que el resto del comando no se lea grueso
    if (propio) lecturasDeCuerpos = { hechas: new Map(), cuenta: 0, desde: Date.now(), presupuesto: { ...ctx.budget } };
    // pasado su tiempo (o el reloj), los cuerpos se juzgan sin leer, con los valores de sus variables: leerlos no puede
    // comerse el reloj y dejar sin leer el resto del comando (`eval "rm $A$B…"` detrás de mil llamadas)
    const sinTiempo = () => vencido() || msEnCuerpos + (Date.now() - lecturasDeCuerpos.desde) > TOPE_MS_CUERPOS;
    try {
      const cuerpos = cuerposQueLlama(t);
      if (cuerpos.length && sinTiempo()) {
        // juzgados sin leer, los valores de sus variables van sueltos: `$A$B` con A=.ty y B=con no se juntan. Con el reloj
        // del freno vencido, un cuerpo con una expansión que pasa así quedó sin leer. Pasado sólo el tope de los cuerpos,
        // el resto del comando todavía se lee entero y lo juzga
        const v = unreadTextVerdict(cuerpos.join('\n'), cwd, 'más tiempo leyendo funciones del que el freno se da');
        if (!v && vencido() && cuerpos.some((c) => /[$`]/.test(c))) sinJuzgar('el cuerpo de una función que usa variables');
        return v;
      }
      // cada cuerpo se lee en una subshell que deja el estado como estaba: el de cada variable se calcula una vez por llamada
      const estadoDe = new Map();
      const estadoDeLa = (n) => {
        if (!estadoDe.has(n)) estadoDe.set(n, `${n}=${JSON.stringify(ctx.substitutionsOf[n] || [])}${JSON.stringify((ctx.arrays || {})[n] || [])}${JSON.stringify(expandir(`"\${${n}}"`).patterns)}`);
        return estadoDe.get(n);
      };
      for (const c of cuerpos) {
        if (sinTiempo()) return unreadTextVerdict(cuerpos.join('\n'), cwd, 'más tiempo leyendo funciones del que el freno se da');
        const estado = variablesDelCuerpo(c).map(estadoDeLa);
        const clave = [cwd, c, ...estado].join('\0');
        if (lecturasDeCuerpos.hechas.has(clave)) { const v = lecturasDeCuerpos.hechas.get(clave); if (v) return v; continue; }
        if (++lecturasDeCuerpos.cuenta > 512) return unreadTextVerdict(cuerpos.join('\n'), cwd, 'funciones que se llaman unas a otras más de 512 veces');
        lecturasDeCuerpos.hechas.set(clave, null);     // mientras se lee: desde adentro no se lee otra vez
        const v = enSubshell(() => nombraAlcance(c, cwd, prof));
        lecturasDeCuerpos.hechas.set(clave, v);
        if (v) return v;
      }
      return null;
    } finally {
      if (propio) {
        msEnCuerpos += Date.now() - lecturasDeCuerpos.desde;
        if (!vencido()) Object.assign(ctx.budget, lecturasDeCuerpos.presupuesto);
        lecturasDeCuerpos = null;
      }
    }
  };
  // lo que lleva leyendo cuerpos de funciones esta decisión, y su tope: menos de la mitad del reloj
  let msEnCuerpos = 0;
  const TOPE_MS_CUERPOS = 2000;
  /**
   * Lo que imprime cada `find` de un texto de comando (una sustitución, la fuente de un `read`), juzgado como lo que
   * encuentra y le llega a `prog` (T-1407): sus reglas deciden, como con xargs. Un `cd` del texto mueve su carpeta.
   */
  const findQueLlega = (t, cwd0, prog) => {
    if (!/\bg?find\b/.test(String(t))) return null;
    let cwd = cwd0;
    for (const seg of sp.segmentos(String(t), { keepSubst: true })) {
      const pp = sp.parseSimpleCommand(seg.texto);
      const i0 = programa(pp.words); const p = progDe(pp.words[i0]);
      if (CAMBIAN_CARPETA.has(p)) { cwd = nuevaCarpeta(p, pp.words.slice(i0 + 1), cwd); continue; }
      if (p !== 'find' && p !== 'gfind') continue;
      const v = juzgarFind(pp.words.slice(i0 + 1), cwd, 1, { prog: prog || 'la redirección', como: 'le llega' });
      if (v) return v;
    }
    return null;
  };
  /**
   * ¿Esta palabra NOMBRA el alcance (para lo que alimenta a un `xargs` o arma una sustitución)? → la ruta, o null; o el
   * veredicto indecidible (un objeto) si una sustitución adentro pasó el tope de anidamiento en alcance.
   */
  const alimenta = (raw, cwd, prof, opts, sinAlternativas, soloElNombre) => {
    if (isUncutSubshell(raw)) return unreadTextVerdict(raw, cwd, 'una subshell que el freno no supo separar del comando');
    if (!sinAlternativas) for (const alt of parameterDefaultReadings(raw)) { const v = alimenta(alt, cwd, prof, opts, true, soloElNombre); if (v) return v; }
    const r = expandir(raw, opts);
    for (const t of r.substitutions) { const v = nombraAlcance(t, cwd, prof + 1, marcoDe(raw, t)); if (v) return v; }
    // por una variable, sin la excepción de `basename`: la asignación pudo pegarle texto que no se ve acá
    for (const n of variablesUsedIn(raw)) for (const t of (ctx.substitutionsOf[n] || [])) { const v = nombraAlcance(t, cwd, prof + 1); if (v) return v; }
    // …y lo que imprimen las funciones que llaman esas sustituciones (`x=$(g); echo "$x" | xargs rm`, T-1412)
    for (const t of [...r.substitutions, ...variablesUsedIn(raw).flatMap((n) => ctx.substitutionsOf[n] || [])]) {
      const v = nombraAlgunCuerpo(t, cwd, prof + 1); if (v) return v;
    }
    for (const p of r.patterns) {
      if (p === '') continue;
      const v = veredicto(p, cwd, false);
      if (!v) continue;
      if (v.tipo === 'archivo' || v.tipo === 'carpeta') return v.ruta;
      // un comodín o algo sin resolver en alcance; un nombre literal que sólo EMPIEZA con production, no (X7), ni un
      // comodín que empieza con production y no casa con ningún nombre protegido cuando lo lee `basename` (T-1067:
      // `"t-$(basename $f).log"` con `for f in scripts/tests/production-*.test.js`)
      if (v.alcance && ((!v.literal && !(soloElNombre && v.sinNombreProtegido && !armaProtegido(p, soloElNombre)))
        || r.undecidable || r.unknown)) return v.ruta;
    }
    return null;
  };
  /**
   * La excepción de T-1067, en su forma mínima: `basename "$f" [sufijo]` como único comando de una sustitución, con `f` la
   * variable de un `for f in …` del mismo comando, nunca reasignada, y `basename` sin redefinir. Cada vuelta del bucle le
   * da UN nombre, y `basename` devuelve sólo su último nombre: sin carpeta, la salida no sube hasta una carpeta protegida.
   * Con una opción, un comodín escrito (puede expandirse a dos nombres, y el segundo sería el sufijo) o un sufijo que no
   * es letras simples, o con `$f` sin comillas, no hay excepción. `{ sufijo }` o null.
   */
  const soloElNombreDe = (prog, args) => {
    if (prog !== 'basename' || !args.length || args.length > 2 || args.some((a) => a.startsWith('-'))) return null;
    if (args.length === 2 && !/^[A-Za-z0-9._-]+$/.test(args[1])) return null;
    // entre comillas: sin ellas, un nombre con espacios (o un `IFS` cambiado) se parte y `basename` toma un pedazo
    const m = /^"\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})"$/.exec(args[0]);
    if (!m) return null;
    const n = m[1] || m[2];
    // una lista de lo permitido, no de las asignaciones (hay muchas: `printf -v`, `mapfile`, `${f:=…}`, `((f=…))`, `eval`…):
    // `f` aparece una sola vez como variable de un `for` y después sólo leída entera (`$f`, `${f}`); ninguna orden del
    // comando asigna por un nombre armado, ni redefine `basename`
    const todo = String(cmd);
    const delFor = new RegExp(`\\bfor\\s+${n}\\s+in\\b`, 'g');
    if ((todo.match(delFor) || []).length !== 1) return null;
    const resto = todo.replace(delFor, ' ').replace(new RegExp(`\\$(?:${n}|\\{${n}\\})(?!\\w)`, 'g'), ' ');
    if (new RegExp(`(?<![\\w-])${n}(?!\\w)`).test(resto)) return null;
    if (/\b(?:eval|source|printf|read|mapfile|readarray|getopts|declare|typeset|local|export|readonly|let|select|alias|function|trap|IFS)\b|\(\(|(?:^|[\s;&|(\x60])\.\s|\bbasename\s*\(/.test(todo)) return null;
    return { sufijo: args.length === 2 ? args[1] : '' };
  };
  /**
   * El texto que la palabra pega a los dos lados de `$(<texto>)`, si es letras simples (de la izquierda, sólo lo que
   * sigue a la última `/`): `{ izq, der }`, o null si no está una sola vez, está entre comillas simples o en una comilla
   * invertida, fuera de comillas dobles, o lo pegado no se lee (otra expansión, un comodín, una barra a la derecha).
   * Sin marco no hay excepción.
   */
  const marcoDe = (raw, texto) => {
    const s = String(raw); const hueco = `$(${texto})`; const i = s.indexOf(hueco);
    if (i < 0 || s.indexOf(hueco, i + 1) >= 0) return null;
    // entre comillas dobles: sin ellas, un nombre con espacios se parte en varias palabras (una puede ser protegida)
    if (/['\\]/.test(s) || (s.slice(0, i).match(/"/g) || []).length % 2 !== 1) return null;
    const izq = s.slice(0, i).replace(/"/g, ''); const der = s.slice(i + hueco.length).replace(/"/g, '');
    const izqUltimo = izq.slice(izq.lastIndexOf('/') + 1);
    const LETRAS = /^[A-Za-z0-9._@%+=:,-]*$/;
    return LETRAS.test(izqUltimo) && LETRAS.test(der) ? { izq: izqUltimo, der } : null;
  };
  /**
   * ¿El nombre que arma la palabra puede ser uno protegido? Es lo pegado a la izquierda, lo que devuelve `basename` (un
   * nombre del comodín `p`, o ese nombre sin el sufijo) y lo pegado a la derecha (T-1067, tercera vuelta del pase:
   * `"$(basename "$f").json"` con `production-ind?x`).
   */
  const armaProtegido = (p, { sufijo, marco }) => {
    if (!marco) return true;
    const sinBarra = sp.sinBarrasFinales(String(p)); const base = sinBarra.slice(sinBarra.lastIndexOf('/') + 1);
    let re; try { re = sp.patternToRegExp(base, { nocase: true }); } catch { return true; }
    const izq = marco.izq.toLowerCase(); const der = marco.der.toLowerCase();
    return NOMBRES_PROTEGIDOS.some((n0) => {
      const n = n0.toLowerCase();
      if (n.length < izq.length + der.length || !n.startsWith(izq) || !n.endsWith(der)) return false;
      const medio = n.slice(izq.length, n.length - der.length);
      return re.test(medio) || (!!sufijo && re.test(medio + sufijo));
    });
  };
  /** ¿El texto (de una sustitución) nombra el alcance protegido en alguna de sus palabras? (la ruta, o un veredicto al tope) */
  const nombraAlcance = (texto, cwd0, prof, marco) => {
    if (prof > MAX_NESTING) return unreadTextVerdict(texto, cwd0, NESTING_REASON);
    let cwd = cwd0;
    const segsT = sp.segmentos(texto, { keepSubst: true });
    for (let k = 0; k < segsT.length; k++) {
      const pp = sp.parseSimpleCommand(segsT[k].texto);
      const i0 = programa(pp.words); const prog = progDe(pp.words[i0]);
      if (CAMBIAN_CARPETA.has(prog)) { cwd = nuevaCarpeta(prog, pp.words.slice(i0 + 1), cwd); continue; }
      const args = pp.words.slice(i0 + 1);
      const deBasename = marco && segsT.length === 1 ? soloElNombreDe(prog, args) : null;
      const soloElNombre = deBasename ? { ...deBasename, marco } : null;
      for (const raw of args) { const v = alimenta(raw, cwd, prof, undefined, false, soloElNombre); if (v) return v; }
      for (const red of pp.redirections) {
        if (red.target === null || red.dup) continue;
        const v = alimenta(red.target, cwd, prof, red.op === '<<<' ? { hereString: true } : undefined);
        if (v) return v;
      }
      sp.applyAssignments(ctx, pp, { previousSep: k ? segsT[k - 1].sep : '' });   // reasignación seguida: reemplaza (#28)
    }
    return null;
  };

  /** El índice del programa de verdad en las palabras (saltea `sudo -u x`, `env A=b`, `timeout 5`, `nice -n 5`…). */
  function programa(words) {
    let i = 0;
    while (i < words.length) {
      const b = pal(words[i]).split('/').pop();
      if (!Object.prototype.hasOwnProperty.call(PREFIJOS_DE_PROGRAMA, b)) break;
      const conArg = PREFIJOS_DE_PROGRAMA[b];
      i++;
      while (i < words.length) {
        const a = pal(words[i]);
        if (a === '--') { i++; break; }
        if (b === 'env' && /^[A-Za-z_]\w*=/.test(a)) { i++; continue; }
        if (!/^-./.test(a)) break;
        i += conArg && conArg.test(a) ? 2 : 1;
      }
      if ((b === 'timeout' || b === 'gtimeout') && i < words.length) i++;  // la duración
    }
    return i;
  }
  /** La carpeta después de `cd`/`pushd`/`chdir`/`popd` (null = desconocida). */
  function nuevaCarpeta(prog, args, cwd) {
    if (prog === 'popd') return null;
    let k = 0;
    while (k < args.length) {
      const a = pal(args[k]);
      if (a === '--') { k++; break; }
      if (/^-[PLeqs@]+$/.test(a)) { k++; continue; }
      break;
    }
    if (k >= args.length) return prog === 'pushd' ? null : escPatron(home);   // `cd` solo va al HOME; `pushd` solo intercambia
    const a0 = pal(args[k]);
    if (a0 === '-' || /^[+-]\d+$/.test(a0)) return null;                   // `cd -`, `pushd +1`: no se sabe adónde
    const r = expandir(args[k]);
    if (r.undecidable || r.unknown || r.patterns.length !== 1) return null; // una variable sin resolver: desconocida
    return unir(cwd, r.patterns[0]);                                          // un comodín queda como patrón (`.tyc*`)
  }
  /** `git -C <dir>` y `make -C <dir>` fijan la carpeta de SU segmento (AC 12). */
  const carpetaDeSegmento = (prog, args, cwd) => {
    if (prog !== 'git' && prog !== 'make') return cwd;
    let c = cwd;
    for (let k = 0; k < args.length; k++) {
      const a = pal(args[k]);
      let d = null;
      if (a === '-C' && args[k + 1] !== undefined) d = args[++k];
      else if (prog === 'make' && /^-C./.test(a)) d = args[k].slice(2);
      else if (prog === 'make' && /^--directory=/.test(a)) d = args[k].slice(args[k].indexOf('=') + 1);
      else if (prog === 'git' && a === '-c') { k++; continue; }
      else if (prog === 'git' && !/^-/.test(a)) break;                     // el subcomando
      if (d !== null) { const r = expandir(d); c = r.undecidable || r.unknown || r.patterns.length !== 1 ? null : unir(c, r.patterns[0]); }
    }
    return c;
  };
  /** ¿Este programa, con estos argumentos, sólo lee? (lectores condicionales: `awk -i`, `sort -o`, git según el subcomando) */
  const esLector = (prog, args) => {
    const t = args.map(pal);
    if (prog === 'awk' || prog === 'gawk') return !t.some((x) => /^-i/.test(x));
    if (prog === 'sort') return !t.some((x) => /^-o|^--output/.test(x));
    if (prog === 'git') {
      // `git -C <dir> restore …`: el argumento de -C/-c NO es el subcomando (revisores)
      let j = 0;
      while (j < t.length) {
        if (t[j] === '-C' || t[j] === '-c') { j += 2; continue; }
        if (t[j].startsWith('-')) { j += 1; continue; }
        break;
      }
      return GIT_LEE.has(t[j]);
    }
    return LECTORES.has(prog);
  };

  /** El programa de un `sed` (las palabras crudas): lo de `-e`/`--expression`, o el primer argumento si no hay `-e`/`-f`. */
  const programaDeSed = (args) => {
    const t = args.map(pal);
    const conBandera = t.some((x) => /^(?:-e|-f|--expression|--file)(?:=|$)|^-[^-]*[ef]/.test(x));
    const out = [];
    for (let k = 0; k < args.length; k++) {
      const a = t[k];
      if (a === '--') { if (!conBandera && args[k + 1] !== undefined) out.push(args[k + 1]); break; }
      // `-e <programa>`, también al final de un grupo (`-ne <programa>`)
      if (/^-[^-]*e$/.test(a) || a === '--expression') { if (args[k + 1] !== undefined) out.push(args[k + 1]); k++; continue; }
      if (/^--expression=/.test(a)) { out.push(args[k].slice(args[k].indexOf('=') + 1)); continue; }
      if (/^-[^-]*[fl]$/.test(a) || a === '--file') { k++; continue; }              // el guion de -f se LEE; -l lleva número
      if (/^-[^-]*e./.test(a)) { out.push(args[k]); continue; }                     // `-e<programa>` pegado: la palabra entera
      if (/^-/.test(a)) continue;
      if (!conBandera) { out.push(args[k]); break; }                                // el programa; lo que sigue son archivos
    }
    return out;
  };

  /**
   * `find` que borra o ejecuta un escritor: baja a las subcarpetas (AC 13b), y su PUNTO DE PARTIDA también es un destino
   * (`find <archivo> -delete` lo borra, #10). `fuente`: este `find` alimenta a un `xargs` escritor (`{ prog }`), así que lo
   * que encuentra se escribe igual que con `-delete` (#6, #17).
   * Los patrones se juntan como los junta find: con Y, salvo que la expresión tenga `-o` (#25). Un patrón negado no amplía
   * lo que se toma con Y; con `-o` vale `*`, y un grupo negado (`! \( … \)`) también.
   */
  const juzgarFind = (args, cwd, prof, fuente) => {
    let j = 0;
    while (j < args.length && /^-[HLPEXdsx]+$/.test(pal(args[j]))) j++;         // -L, -H, -P (y juntas, `-HL`) no son la carpeta
    // `-L` o `-follow`: find entra en los enlaces, y uno debajo de la carpeta del `-path` puede llevar a cualquier lado
    const sigueEnlaces = args.slice(0, j).some((a) => /L/.test(pal(a))) || args.slice(j).some((a) => pal(a) === '-follow');
    const inicios = [];
    while (j < args.length && !/^[-(!]/.test(pal(args[j])) && pal(args[j]) !== ')') inicios.push(args[j++]);
    const expr = args.slice(j);
    let borra = !!fuente; let profundidadCero = false; let conO = false; let grupoNegado = false;
    const patrones = []; const escritores = []; let trasAccion = false;
    // con `-o` cada rama escribe lo suyo: una escritura sin un patrón antes en su rama (`find . -delete -o -name x`) toma
    // todo, aunque otra rama tenga un nombre
    let filtroEnRama = false; let escribeSinFiltro = false;
    const escribe = () => { trasAccion = true; if (!filtroEnRama) escribeSinFiltro = true; };
    for (let k = 0; k < expr.length; k++) {
      const a = pal(expr[k]);
      const negado = k > 0 && (pal(expr[k - 1]) === '!' || pal(expr[k - 1]) === '-not');
      // con find en una tubería, lo que escribe es lo que imprime: un patrón de después de lo que imprime (`-print`, un
      // `-exec` que escribe a la salida, `-fprint /dev/stdout`) no lo acota
      if (fuente && /^-(?:print0?|printf|ls|fprint0?|fprintf|fls|exec|execdir|ok|okdir)$/.test(a)) escribe();
      if (a === '-o' || a === '-or' || a === ',') { conO = true; filtroEnRama = false; }
      else if (a === '(' && negado) grupoNegado = true;
      // find evalúa de izquierda a derecha: un patrón de después de la escritura no acota lo que ella ya vio
      else if (a === '-delete') { borra = true; escribe(); }
      else if (a === '-maxdepth' && expr[k + 1] !== undefined) { if (pal(expr[k + 1]) === '0') profundidadCero = true; k++; }
      else if (FIND_PATRON.has(a) && expr[k + 1] !== undefined) {
        const v = pal(expr[++k]);
        if (!negado) filtroEnRama = true;
        // `-path`: sólo el último componente (la carpeta del patrón se ignora, por el lado seguro)
        patrones.push({ glob: /path|wholename/.test(a) ? (v.split('/').pop() || '*') : v, ci: a.startsWith('-i'), negado, ruta: /path|wholename/.test(a) ? v : null, trasAccion });
      } else if ((a === '-regex' || a === '-iregex') && expr[k + 1] !== undefined) { k++; if (!negado) filtroEnRama = true; patrones.push({ glob: '*', ci: true, negado, trasAccion }); }
      else if (FIND_ESCRIBE_ARCHIVO.has(a) && expr[k + 1] !== undefined) {
        const v = juzgarPalabra(expr[++k], cwd, 'find');
        if (v) return v;
        if (a === '-fprintf') k++;
      } else if (/^-(?:exec|execdir|ok|okdir)$/.test(a)) {
        const sub = [];
        for (k += 1; k < expr.length; k++) { const b = pal(expr[k]); if (b === ';' || b === '+') break; sub.push(expr[k]); }
        const i1 = programa(sub); const p = progDe(sub[i1]);
        if (p && !esLector(p, sub.slice(i1 + 1))) { escritores.push({ prog: p, args: sub.slice(i1 + 1) }); escribe(); }
      }
    }
    if (!borra && !escritores.length) return null;                                // sin -delete ni escritor: lee
    // los patrones que acotan son los de antes de la escritura; con `-o` cada rama escribe lo suyo y cuentan todos, como
    // siempre (`-name zzz -delete -o -name production.json -delete` borra el catálogo en la segunda)
    const acotan = conO ? patrones : patrones.filter((x) => !x.trasAccion);
    const casa = (pt, nombre) => globDeFind(pt.glob, pt.ci).test(nombre);
    const tomaElNombre = (nombre) => {
      if (grupoNegado || (conO && escribeSinFiltro)) return true;
      const positivos = acotan.filter((x) => !x.negado);
      if (conO) return !acotan.length || positivos.some((pt) => casa(pt, nombre)) || positivos.length < acotan.length;
      return positivos.every((pt) => casa(pt, nombre));
    };
    const conQue = () => {
      const positivos = acotan.filter((x) => !x.negado).map((x) => x.glob);
      return positivos.length && !conO && !grupoNegado ? ` con «${corto(positivos.join(' y '))}»` : '';
    };
    const que = fuente ? `${fuente.como || 'xargs le pasa'} a «${fuente.prog}» lo que find encuentra` : 'find borra o reescribe lo que encuentra';
    // `{}` dentro de una palabra del escritor (`-exec cp {} <P>/{}`) es el nombre que find encontró: vale `*`, como la marca
    // de `xargs -I` (#12). `{}` solo es el mismo nombre que encontró find: lo cubre la bajada de abajo.
    const conMarca = (raw) => (pal(raw) !== '{}' && pal(raw).includes('{}') ? raw.split('{}').join('${__XARGS_MARCA__}') : raw);
    for (const e of escritores) {
      const argsM = e.args.map(conMarca);
      // `-exec sh -c '…'`: el texto corre como shell (#8)
      const vEj = judgeShellText(e.prog, argsM, cwd, prof, {}); if (vEj) return vEj;
      for (let x = 0; x < e.args.length; x++) {
        if (pal(e.args[x]) === '{}') continue;
        const v = juzgarPalabra(argsM[x], cwd, e.prog, undefined, argsM[x] !== e.args[x]); if (v) return v;
      }
    }
    // el punto de partida mismo (#10): también con `-maxdepth 0`
    const borraCarpeta = fuente ? BORRAN_O_MUEVEN.has(fuente.prog) : escritores.some((e) => BORRAN_O_MUEVEN.has(e.prog));
    for (const raw of inicios) {
      const r = expandir(raw);
      for (const p of r.patterns) {
        if (p === '') continue;
        const v = veredicto(p, cwd, r.undecidable);
        if (!v || !v.tipo) continue;
        const nombre = v.ruta.split('/').pop();
        if (v.tipo === 'indecidible') return motivoIndecidible(raw, r.reason);
        // `find ~/.tycon/state -delete` sin filtro la vacía y la borra; con un filtro (`-name 'active*'`) borra sólo eso
        const vaciaElEstado = v.estado && borra && !fuente && !escritores.length && !acotan.length;
        if ((v.tipo === 'archivo' || (v.tipo === 'carpeta' && (borraCarpeta || vaciaElEstado))) && tomaElNombre(nombre)) {
          return { motivo: `ese comando ESCRIBE sobre ${v.ruta} (${fuente ? `${fuente.como || 'xargs le pasa'} a «${fuente.prog}»` : 'find borra o reescribe'} su punto de partida «${corto(pal(raw))}»).` };
        }
      }
    }
    if (profundidadCero) return null;                                              // `-maxdepth 0`: no baja
    // `-path` con su comienzo escrito (`find . -path './guides/*'`): find sólo devuelve lo que empieza así, y la bajada se
    // mira desde esa carpeta (T-1407). Con `-o`, negado o sin mirar mayúsculas, desde el punto de partida
    const desdePath = (p) => {
      if (sigueEnlaces || conO || grupoNegado || !sp.patternIsLiteral(p)) return p;
      const ini = sp.patternToLiteral(p).replace(/\/+$/, '');
      for (const x of patrones) {
        if (x.negado || x.ci || !x.ruta || x.trasAccion) continue;
        const corte = x.ruta.search(/[*?[\\]/);
        const fijo = corte < 0 ? x.ruta : x.ruta.slice(0, corte);
        const dir = fijo.slice(0, fijo.lastIndexOf('/') + 1).replace(/\/+$/, '');
        if (dir && dir !== ini && dir.startsWith(`${ini}/`)) return escPatron(dir);
      }
      return p;
    };
    for (const raw of (inicios.length ? inicios : ['.'])) {
      const r = expandir(raw);
      for (const p of r.patterns) {
        const k2 = alcanceDeFind(conHome(desdePath(p)), cwd, r.unknown || r.undecidable);
        const nombres = [...(k2.catalogo ? CATALOGOS : []), ...(k2.estados ? ESTADOS : [])];
        const hit = nombres.find(tomaElNombre);
        if (hit && k2.indecidible) return motivoIndecidible(raw, k2.indecidible);
        if (hit) return { motivo: `ese comando ESCRIBE sobre ${hit} (${que} debajo de «${corto(pal(raw))}»${conQue()}).` };
      }
    }
    return null;
  };
  /**
   * Desde esta carpeta, ¿`find` alcanza el catálogo (un repo, `.tycon/`) o el índice y la memoria (la carpeta del estado
   * `~/.tycon/state`, la vieja del pipeline, o un ancestro de cualquiera de las dos)?
   */
  const alcanceDeFind = (p, cwd, desconocida) => {
    const todo = { catalogo: true, estados: true };
    if (desconocida) return todo;
    const conBarra = unir(cwd, p);
    if (conBarra === null || !esAbsoluta(conBarra)) return todo;                 // carpeta desconocida
    // `find ~/.tycon/*/` es la misma carpeta que sin la barra del final: con ella, la comparación con los ancestros no casaba.
    // La raíz (`/`, y `C:/` en Windows) queda como está
    const abs = conBarra.replace(/([^/:])\/+$/, '$1');
    const comps = abs.split('/').filter(Boolean);
    const ultima = comps.length ? comps[comps.length - 1] : '';
    if (componenteEs(ultima, '.tycon-pipeline')) return { catalogo: false, estados: true };
    // `.tycon/state` guarda el índice y la memoria, y `.tycon` la tiene adentro: también la de otra casa (T-1122)
    if (componenteEs(ultima, CARPETA_DE_ESTADO) && comps.length >= 2 && componenteEs(comps[comps.length - 2], '.tycon')) return { catalogo: false, estados: true };
    if (componenteEs(ultima, '.tycon')) return todo;
    const ancestros = [...new Set(carpetasDelEstado.flatMap((raiz) => raiz.toLowerCase().split('/').map((_, k, a) => a.slice(0, k + 1).join('/') || '/')))];
    if (!sp.patternIsLiteral(abs)) {
      let re; try { re = sp.patternToRegExp(abs, { nocase: true }); } catch { return todo; }
      if (ancestros.some((x) => re.test(x))) return todo;
      // `find ~/.tycon/state/* -name 'production-index.json'` arranca en cada archivo de la carpeta del estado: el índice,
      // la memoria y el firewall pueden ser un punto de partida
      if (carpetasDelEstado.some((raiz) => ESTADOS.some((n) => re.test(`${raiz}/${n}`)))) return { catalogo: false, estados: true };
      return { catalogo: false, estados: false };
    }
    const lit = sp.patternToLiteral(abs);
    if (ancestros.includes(lit.toLowerCase())) return todo;                     // `~`, la carpeta de Claude Code, `/`: un ancestro
    // la raíz de la unidad donde vive una de las carpetas del estado
    if (WIN && /^[a-z]:\/?$/i.test(lit) && carpetasDelEstado.some((r) => r.toLowerCase().startsWith(lit.slice(0, 2).toLowerCase()))) return todo;
    if (existeCarpeta(path.join(lit, '.tycon'))) return { catalogo: true, estados: false };   // un repo
    // una carpeta de repos (un hijo con `.tycon/`). 🔴 Lo que NO se pudo mirar no es «fuera de alcance»: con más de
    // MAX_HIJOS_FIND hijos, o sin permiso para leerla, el catálogo de un hijo puede estar ahí — es indecidible y frena con
    // su motivo (AC 14). Antes las dos cosas caían en «no hay nada» en silencio (revisión de la tanda A, punto 1).
    let hijos;
    try { hijos = fs.readdirSync(lit, { withFileTypes: true }); } catch (e) {
      if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return { catalogo: false, estados: false };   // no existe: nada que borrar
      // sin «no pude» en el texto: no es una falla del freno, y esas palabras la mandarían a hook-errors.log (AC 14)
      return { catalogo: true, estados: false, indecidible: `la carpeta no se deja leer para saber si adentro hay un repo (${(e && e.code) || 'error'})` };
    }
    // sólo una carpeta (o un enlace, por si `find -L` lo sigue) puede ser un repo; un archivo no
    const carpetas = hijos.filter((h) => h.isDirectory() || h.isSymbolicLink());
    if (carpetas.length > MAX_HIJOS_FIND) return { catalogo: true, estados: false, indecidible: `una carpeta con ${carpetas.length} subcarpetas: más de las ${MAX_HIJOS_FIND} que el freno revisa buscando un repo` };
    for (let k = 0; k < carpetas.length; k++) {
      if (k % 256 === 255 && vencido()) return { catalogo: true, estados: false, indecidible: 'se acabó el tiempo revisando la carpeta en busca de un repo' };
      if (existeCarpeta(path.join(lit, carpetas[k].name, '.tycon'))) return { catalogo: true, estados: false };
    }
    return { catalogo: false, estados: false };
  };

  /**
   * Lo que un segmento le pasa a la tubería, para `xargs` y para un shell que lee su entrada: sus palabras, y además lo que
   * lista sin nombrarlo (`ls` sin operandos lista la carpeta de trabajo, #16) y lo que encuentra `find` (#6, #17).
   */
  const pipeEntry = (pp, cwd) => {
    const i0 = programa(pp.words);
    const prog = progDe(pp.words[i0]); const args = pp.words.slice(i0 + 1);
    const crudos = [...pp.words.map((raw) => ({ raw })),
      ...pp.redirections.filter((x) => x.target !== null && !x.dup).map((x) => ({ raw: x.target, opts: x.op === '<<<' ? { hereString: true } : undefined }))];
    if (prog === 'ls' && !args.some((a) => !/^-/.test(pal(a)))) crudos.push({ raw: '*' });
    // lo que imprime un `echo`/`printf` con sus escapes ya leídos (`printf '<ruta>\n'`, `printf '<ruta>\0'`), cortado
    // donde lo corta xargs: en blancos, renglones y NUL (T-1385)
    const impreso = printedText(prog, args) || [];
    for (const c of camposDe(impreso, (t) => t.split(/[\s\0]+/))) crudos.push({ raw: citarParaShell(c), campo: true });
    // lo impreso entero: xargs con -0, -d o -I lo corta de otra forma (T-1422)
    return { crudos, cwd, prog, args, impreso };
  };
  /**
   * Los campos de lo que imprime un comando, cortados con `cortar`. Hasta 64 se juzgan todos; de los de más, los que
   * pueden nombrar algo protegido (una mención, un punto o una casa delante, un comodín): ninguno se descarta en silencio
   * por el tope (T-1413).
   */
  const camposDe = (impreso, cortar) => {
    const todos = [...new Set(impreso.flatMap((t) => cortar(String(t))).filter(Boolean))];
    // también sin las comillas ni las barras, que xargs saca después (`"x/.t'y'con/…"`)
    const puedeNombrar = (c) => [c, c.replace(/\\([\s\S])/g, '$1').replace(/['"]/g, '')].some((x) => /tycon|produc|state|^[.~]|[*?[{]/i.test(x));
    return todos.length <= 64 ? todos : [...todos.slice(0, 64), ...todos.slice(64).filter(puedeNombrar)];
  };
  /**
   * Las entradas de tubo de un texto entero (el de un `<(…)`), con su carpeta de trabajo, y lo que imprimen las funciones
   * que ese texto llama (`xargs rm < <(g)`, T-1412). `conFunciones` en falso para los cuerpos que ya vienen de
   * `cuerposQueLlama`, que suma a cualquier profundidad.
   */
  const pipeEntriesOf = (txt, cwd0, conFunciones = true) => {
    let cwd = cwd0; const out = [];
    for (const seg of sp.segmentos(txt, { keepSubst: true })) {
      const pp = sp.parseSimpleCommand(seg.texto);
      const i0 = programa(pp.words); const prog = progDe(pp.words[i0]);
      if (CAMBIAN_CARPETA.has(prog)) { cwd = nuevaCarpeta(prog, pp.words.slice(i0 + 1), cwd); continue; }
      out.push(pipeEntry(pp, cwd));
    }
    if (conFunciones) for (const c of cuerposQueLlama(txt)) out.push(...pipeEntriesOf(c, cwd0, false));
    return out;
  };
  /**
   * Los campos de un texto que le llega a un `read` (un heredoc, un `<<<`), con sus variables: `$F` dentro del texto
   * vale lo que la variable vale, y lo que la arma una sustitución también llega.
   */
  const ecos = (t) => [...ecosDeCampos(t), ...variablesUsedIn(String(t)).flatMap((n) => [
    ...expandir(`"\${${n}}"`).patterns.map((x) => sp.patternToLiteral(x)).flatMap((x) => ecosDeCampos(x)),
    ...conCampos(ctx.substitutionsOf[n] || []),
  ])];
  /** El texto de un `<(…)` (una palabra o el destino de un `<`), o null. */
  const processSubstitutionText = (raw) => { const m = /^<\(([\s\S]*)\)$/.exec(String(raw)); return m ? m[1] : null; };
  /**
   * Los textos de comando de los que lee un `read` o un `mapfile` del segmento `k`, además de su tubería: su `< <(…)` o su
   * `<<<`, y los del cierre que lo encierra (`while read f; do …; done < <(git ls-files .tycon)`). Un `<<<` cuenta
   * como un `echo` de su palabra, con las sustituciones de las variables que usa.
   */
  const entradasDeLectura = (pp0, segs, parsed, k) => {
    const out = [];
    const deRedirecciones = (pp) => {
      for (const red of pp.redirections) {
        if (red.target === null || red.dup) continue;
        if (red.op === '<<<') {
          out.push(`echo ${red.target}`, ...ecos(pal(red.target)), ...variablesUsedIn(red.target).flatMap((n) => ctx.substitutionsOf[n] || []));
        } else if (red.op === '<') { const t = processSubstitutionText(red.target); if (t !== null) out.push(t); }
      }
    };
    deRedirecciones(pp0);
    // los cierres que encierran este segmento: un `done`, un `fi`, un `esac`, o un grupo (`{ …; } < <(…)`: el partidor lo
    // deja como un segmento sin palabras detrás de un `)`). Los de un lazo o un `if` que abre después no cuentan, tampoco
    // después de salir del que lo encierra; los de un grupo, sí, por el lado seguro
    // `piso`: el nivel del último cierre que encerraba; uno que cierra un lazo abierto después de salir no cuenta
    let abiertos = 0; let piso = 0;
    for (let j = k + 1; j < segs.length; j++) {
      const pj = parsed[j];
      const w0 = pj.words.length ? pal(pj.words[0]) : '';
      if (pj.reserved.some((r) => r === 'while' || r === 'until' || r === 'if') || w0 === 'for' || w0 === 'select' || w0 === 'case') abiertos++;
      else if (w0 === 'done' || w0 === 'fi' || w0 === 'esac') {
        if (abiertos <= piso) { deRedirecciones(pj); piso = abiertos - 1; }
        abiertos--;
      } else if (!pj.words.length && segs[j - 1].sep === ')' && abiertos <= piso) deRedirecciones(pj);
    }
    return out;
  };

  /**
   * ¿A un lector como awk, lo que le pasa xargs le llega en el lugar del programa? Con `-f` el programa está en un archivo:
   * no. Con `-e`, si su valor lleva la marca de xargs. Si no, si la primera palabra que no es opción falta o lleva la marca.
   */
  const programaPorLaEntrada = (argsM) => {
    const marcado = (raw) => String(raw).includes('${__XARGS_MARCA__}');
    let i = 0; let conE = false;
    while (i < argsM.length) {
      const w = pal(argsM[i]);
      if (w === '--') { i++; break; }
      if (w === '-f' || /^-f./.test(w)) return false;
      if (w === '-e') { conE = true; if (marcado(argsM[i + 1] || '')) return true; i += 2; continue; }
      if (/^-[Fvil]$/.test(w)) { i += 2; continue; }
      if (/^-/.test(w)) { i++; continue; }
      break;
    }
    if (conE) return false;
    return i >= argsM.length || marcado(argsM[i]);
  };

  /**
   * ¿Lo que pasa xargs le llega a `p` (un programa de POR_XARGS) en el lugar del programa? Con un `-c`, `-e`, `-r`,
   * `--eval` o `eval`, si su valor lleva la marca o falta; si no, si la primera palabra que no es opción falta o lleva la
   * marca (un guion escrito recibe lo que llega como argumentos). awk, con programaPorLaEntrada. A los que corren un
   * programa (npx, npm exec, uv run…) les llega si la marca está en cualquier lugar o termina en un `-c` o `-e` sin valor.
   */
  const llegaAlPrograma = (p, argsM) => {
    const marcado = (raw) => String(raw).includes('${__XARGS_MARCA__}');
    const flagDePrograma = /^(?:-c|-e|-E|-r|-p|--eval|--print|-command|eval)$/i;
    if (/^[gmn]?awk$/.test(p)) return programaPorLaEntrada(argsM);
    if (/^(?:npx|pnpx|bunx|uvx|npm|pnpm|yarn|uv|pipx|pyenv|mise|conda|poetry|pipenv)$/.test(p)) {
      return !argsM.length || argsM.some(marcado) || flagDePrograma.test(pal(argsM[argsM.length - 1]));
    }
    let i = 0;
    while (i < argsM.length) {
      const w = pal(argsM[i]);
      if (flagDePrograma.test(w)) return i + 1 >= argsM.length || marcado(argsM[i + 1]);
      if (/^-c./.test(w)) return marcado(argsM[i]);
      if (w === '--') { i++; break; }
      if (/^-/.test(w)) { i++; continue; }
      break;
    }
    return i >= argsM.length || marcado(argsM[i]);
  };

  /** `xargs`/`parallel` con un escritor: escribe sobre lo que nombra cualquier segmento anterior de su tubería (AC 13a). */
  /**
   * El separador de `xargs -d <valor>` (`valor`, la palabra escrita): un carácter, o un escape de C que xargs lee (`\n`,
   * `\t`, `\0NNN`, `\xHH`). null si no se sabe (una variable, una sustitución, más de un carácter): xargs corta entonces
   * en blancos, como siempre, que nombra al menos lo mismo.
   */
  const delimitador = (valor) => {
    if (valor === undefined) return null;
    const w = String(valor);
    if (/[$`]/.test(w.replace(/^\$'/, ''))) return null;
    let m; let lit;
    if ((m = /^'([^']*)'$/.exec(w))) lit = m[1];
    else if ((m = /^\$'([\s\S]*)'$/.exec(w))) lit = sp.decodeAnsiC(m[1]);
    else if ((m = /^"([\s\S]*)"$/.exec(w))) lit = m[1].replace(/\\([\\$`"])/g, '$1');
    else if (!/['"]/.test(w)) lit = w.replace(/\\([\s\S])/g, '$1');
    else return null;
    const d = lit.length === 1 ? lit : escapesLeidos(lit).printf;
    return d.length === 1 ? { d } : null;
  };
  const juzgarXargs = (args, cwd, previos, pp, prof, quien) => {
    // `corte`: cómo corta xargs su entrada si no es en blancos (`-0`, `-d`); `deArchivo`: el valor de `-a`/`--arg-file`
    let k = 0; let marca = null; let conJ = false; let corte = null; const deArchivo = [];
    while (k < args.length) {
      const a = pal(args[k]);
      if (a === '--') { k++; break; }
      if (!/^-/.test(a)) break;
      // una opción larga, como la lee getopt: también abreviada (`--re=%` es `--replace=%`). `--replace` sin `=` es la
      // marca `{}`; `--eof` y `--max-lines` sin `=` no llevan argumento: ninguna de las tres se come la palabra que sigue
      if (/^--/.test(a)) {
        const igual = a.indexOf('=');
        const nombre = a.slice(2, igual < 0 ? a.length : igual);
        const cuales = Object.keys(XARGS_LARGAS).filter((o) => o.startsWith(nombre));
        const o = cuales.includes(nombre) ? nombre : (cuales.length === 1 ? cuales[0] : null);
        if (nombre && o === 'replace') { marca = igual < 0 ? '{}' : (a.slice(igual + 1) || '{}'); k++; continue; }
        if (quien === 'parallel') { k += XARGS_CON_ARGUMENTO.test(a) ? 2 : 1; continue; }
        if (nombre && o === 'null') corte = { nul: true };
        if (nombre && o === 'delimiter') corte = delimitador(igual < 0 ? args[k + 1] : String(args[k]).slice(String(args[k]).indexOf('=') + 1));
        if (nombre && o === 'arg-file') deArchivo.push(igual < 0 ? args[k + 1] : args[k].slice(args[k].indexOf('=') + 1));
        k += nombre && o && XARGS_LARGAS[o] && igual < 0 ? 2 : 1;
        continue;
      }
      // un grupo de letras (`-0I{}`, `-tI {}`, `-ti`, `-iX`): cada letra es una opción, hasta la que lleva argumento.
      // `-e` de GNU lleva el suyo sólo pegado: suelto no se come la palabra que sigue (`xargs -e -I@`)
      let salto = 1;
      for (let j = 1; j < a.length; j++) {
        const l = a[j];
        if (l === 'I' || l === 'J') { conJ = l === 'J'; if (j + 1 < a.length) marca = a.slice(j + 1); else { marca = pal(args[k + 1] || ''); salto = 2; } break; }
        if (l === 'i') { marca = a.slice(j + 1) || '{}'; break; }
        if (l === 'e') break;
        if (l === '0' && quien !== 'parallel') corte = { nul: true };
        if (/[LnPsERSda]/.test(l)) {
          // el valor pegado (lo que sigue a las letras en la palabra escrita) o la palabra siguiente
          const pegado = `-${a.slice(1, j + 1)}`;
          const valor = j + 1 === a.length ? args[k + 1] : (String(args[k]).startsWith(pegado) ? String(args[k]).slice(pegado.length) : undefined);
          if (l === 'd' && quien !== 'parallel') corte = delimitador(valor);
          if (l === 'a' && quien !== 'parallel' && valor !== undefined) deArchivo.push(valor);
          if (j + 1 === a.length) salto = 2;
          break;
        }
      }
      k += salto;
    }
    const sub = args.slice(k);
    const i1 = programa(sub); const p = progDe(sub[i1]); const subArgs = sub.slice(i1 + 1);
    if (!p) return null;                                                           // sin programa es `echo`
    // la marca de -I/-J vale `*` en los argumentos del escritor; a parallel le llegan los datos en sus reemplazos aunque no
    // tenga -I: `{}`, `{.}`, `{/}`, `{//}`, `{/.}`, `{n}`… (T-1411)
    const conMarca = (raw) => {
      let w = String(raw);
      if (marca && w.includes(marca)) w = w.split(marca).join('${__XARGS_MARCA__}');
      if (quien === 'parallel') w = w.replace(/\{\d*(?:\.|\/|\/\/|\/\.)?\}/g, '${__XARGS_MARCA__}');
      return w;
    };
    const subArgsM = subArgs.map(conMarca);
    // con -I y un comando que no usa la marca, lo que llega por la entrada no le llega al comando: corre una vez por renglón
    // con sus palabras escritas (T-1422). A parallel, sin la marca, el dato se le pega al final: le llega igual; al `-J` del
    // xargs de macOS, también. Sólo con palabras sin comillas, barras, `$` ni llaves: el shell puede armar la marca con
    // ellas (`@"@"`, `"$M"`, `{{,}}`) y el freno la buscaría en el texto escrito
    const sinEntrada = quien !== 'parallel' && !conJ && marca !== null && marca !== ''
      && !sub.some((raw) => String(raw).includes(marca) || /['"\\$`{]/.test(String(raw)));
    // cómo corta xargs lo que le llega (T-1422): en blancos, salvo con -0 (NUL), -d (ese carácter) o -I (el renglón entero)
    const partirEntrada = quien === 'parallel' ? null
      : corte && corte.nul ? (t) => t.split('\0')
      : corte && corte.d !== undefined ? (t) => t.split(corte.d)
      : marca !== null && !conJ ? (t) => t.split('\n').map((x) => x.trim())
      : null;
    // sin -0 ni -d, xargs saca las comillas y las barras de lo que lee (`echo "'<ruta>'" | xargs rm` borra la ruta): cada
    // campo vale también sin ellas
    const sacaComillas = quien !== 'parallel' && !corte;
    const cortada = (e) => {
      if (!e.impreso || (!partirEntrada && !sacaComillas)) return e;
      let campos = camposDe(e.impreso, partirEntrada || ((t) => t.split(/[\s\0]+/)));
      if (sacaComillas) campos = [...new Set([...campos, ...campos.map((c) => c.replace(/\\([\s\S])/g, '$1').replace(/['"]/g, ''))])].filter(Boolean);
      return { ...e, crudos: [...e.crudos.filter((c) => !c.campo), ...campos.map((c) => ({ raw: citarParaShell(c), campo: true }))] };
    };
    // las fuentes: los segmentos anteriores de la tubería, un `<<<`, un `< <(…)` (#16) y el archivo de `-a` que es una
    // sustitución (`xargs -a <(…) rm`)
    const entradas = sinEntrada ? [] : previos.map(cortada);
    for (const red of (sinEntrada ? [] : pp.redirections)) {
      if (red.target === null || red.dup) continue;
      if (red.op === '<<<') {
        // lo que dice la palabra, cortado como lo corta xargs (`xargs rm <<< "'<ruta>'"`)
        const t = sp.tokens(String(red.target)).join(' ');
        const impreso = sp.patternIsLiteral(t) ? [sp.patternToLiteral(t)] : undefined;
        entradas.push(cortada({ crudos: [{ raw: red.target, opts: { hereString: true } }], cwd, impreso }));
      } else if (red.op === '<') { const t = processSubstitutionText(red.target); if (t !== null) entradas.push(...pipeEntriesOf(t, cwd).map(cortada)); }
    }
    for (const raw of (sinEntrada ? [] : deArchivo)) { const t = processSubstitutionText(raw); if (t !== null) entradas.push(...pipeEntriesOf(t, cwd).map(cortada)); }
    // A un programa de POR_XARGS, lo que llega en el lugar del programa (`xargs -I{} python3 -c {}`, o `-c` sin programa) es
    // su programa: un texto que nombra un estado de producción, escrito o en una variable de valor conocido, se juzga como
    // el programa escrito en el comando. También un heredoc del comando, que le puede llegar por la tubería, desde un grupo
    // o un subshell, o a un `bash -c '… xargs …'`: frena de más si el heredoc no tiene relación con el xargs.
    const llega = INTERPRETE_POR_XARGS.test(p) && llegaAlPrograma(p, subArgsM);
    const mencionEnLoQueLlega = () => {
      if (!llega) return null;
      for (const h of sp.heredocs(cmd)) {
        const m = MENCION_PROTEGIDA.exec(String(h.cuerpo || ''));
        if (m) return { motivo: `ese comando ESCRIBE sobre ${m[0]} (lo nombra un heredoc que puede llegarle a «${p}» como programa por xargs).` };
      }
      for (const e of entradas) {
        if (e.prog === 'find') continue;
        for (const c of e.crudos) {
          const textos = [pal(c.raw), ...expandir(c.raw, c.opts).patterns.map(sp.patternToLiteral)];
          const m = textos.map((x) => MENCION_PROTEGIDA.exec(x)).find(Boolean);
          if (m) return { motivo: `ese comando ESCRIBE sobre ${m[0]} (xargs le pasa a «${p}» un texto que lo nombra, y puede ser su programa: «${corto(c.raw)}»).` };
        }
      }
      return null;
    };
    // Un lector (awk sin -i) no escribe los archivos que le llegan, pero lo que le llega en el lugar del programa (la marca
    // de -I, o sin programa escrito) es su programa. Con el programa escrito (`xargs awk '{print}'`), son archivos que lee.
    if (esLector(p, subArgs)) return mencionEnLoQueLlega();
    // `xargs sh -c '…'`: el texto corre como shell (#8)
    const vEj = judgeShellText(p, subArgsM, cwd, prof, {}); if (vEj) return vEj;
    for (let x = 0; x < subArgs.length; x++) {
      const v = juzgarPalabra(subArgsM[x], cwd, p, undefined, subArgsM[x] !== subArgs[x]);
      if (v) return v;
    }
    // cada dato que llega, puesto en el lugar de la marca (`… | xargs -I{} rm {}.json`, `… | parallel rm {}.json`): el
    // dato puede traer la mitad del nombre y el argumento el resto. Los datos, como en `camposDe`; pasadas 256
    // combinaciones, lo que queda se juzga como un texto sin leer
    const marcaDe = (raw) => (marca && String(raw).includes(marca) ? marca : (quien === 'parallel' && String(raw).includes('{}') ? '{}' : null));
    const conMarcaEscrita = subArgs.filter((raw) => marcaDe(raw));
    if (conMarcaEscrita.length) {
      const datos = camposDe(entradas.filter((e) => e.prog !== 'find').map((e) => e.crudos.map((c) => pal(c.raw)).join('\n')), (t) => t.split('\n'));
      let hechas = 0;
      for (const raw of conMarcaEscrita) {
        for (let d = 0; d < datos.length; d++) {
          if (++hechas > 256) {
            const v0 = unreadTextVerdict(datos.slice(d).map((x) => String(raw).split(marcaDe(raw)).join(x)).join('\n'), cwd, 'más datos de los que el freno pone en el lugar de la marca');
            if (v0) return v0;
            break;
          }
          for (const puesto of new Set([citarParaShell(datos[d]), datos[d]])) {
            const v = juzgarPalabra(String(raw).split(marcaDe(raw)).join(puesto), cwd, p);
            if (v) return v;
          }
        }
      }
    }
    for (const e of entradas) {
      // lo que imprime un `find` lo deciden sus reglas (punto de partida, bajada, patrones), no sus palabras sueltas: el
      // `.` de `cd <P> && find . -name 'timing-*' | xargs rm` no es la carpeta que se borra
      if (e.prog === 'find') { const v = juzgarFind(e.args, e.cwd, prof, { prog: p }); if (v) return v; continue; }
      for (const c of e.crudos) {
        const v = alimenta(c.raw, e.cwd, 0, c.opts);
        if (v && typeof v !== 'string') return v;                                // indecidible en alcance
        if (v) {
          // a un intérprete, el freno no le lee el programa (uno «que sólo lee» corre lo que haya en un json.py de la
          // carpeta): frena igual, pero el motivo no dice que escribe, sino que no puede asegurar que sólo lea, y cómo leer
          if (INTERPRETE_POR_XARGS.test(p)) {
            return { motivo: `no puedo asegurar que ese comando sólo lea ${v}: xargs le pasa ese nombre a «${p}» (lo que le llega de «${corto(c.raw)}»), y un intérprete corre código que el freno no ve («python3 -c», por ejemplo, carga un json.py de la carpeta actual antes que el de verdad). Para sólo leerlo, usá jq o la herramienta de lectura.` };
          }
          return { motivo: `ese comando ESCRIBE sobre ${v} (xargs arma los argumentos de «${p}» con lo que le llega de «${corto(c.raw)}»).` };
        }
      }
    }
    return mencionEnLoQueLlega();
  };

  /** Las lecturas de una palabra como TEXTO que se va a volver a leer como shell (el guion de `bash -c`, lo de `eval`). */
  const scriptReadings = (raw, opts) => {
    const r = expandir(raw, opts);
    if (!r.unknown && !r.undecidable) return r.patterns.slice(0, 16).map(sp.patternToLiteral);
    // con algo sin resolver, la lectura de adentro: `bash -c "rm -f $X"` se lee como `rm -f $X` (X sigue desconocida, y
    // en alcance es indecidible), no como `rm -f *` (un comodín de verdad)
    const m = /^"((?:[^"\\]|\\[\s\S])*)"$/.exec(String(raw));
    if (m) return [m[1].replace(/\\([$`"\\])/g, '$1')];
    return r.patterns.filter((p) => p !== '*').slice(0, 16).map(sp.patternToLiteral);    // `$CMD` solo: no hay nada que ver
  };
  /** Lo que imprime un `echo`/`print`/`printf` (las lecturas posibles), o null si el programa no es uno de ésos. */
  const printedText = (prog, args) => {
    const textos = (raw) => expandir(raw).patterns.map(sp.patternToLiteral);
    if (prog === 'echo' || prog === 'print') {
      let k = 0;
      while (k < args.length && /^-[A-Za-z]+$/.test(pal(args[k]))) k++;
      if (args[k] !== undefined && pal(args[k]) === '--') k++;
      const t = args.slice(k).flatMap(textos).join(' ');
      const decodificado = t.replace(/\\([ntr\\])/g, (_, c) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\' }[c]));
      // con `-e`, en zsh o en `print`, también los escapes numéricos (`\x2e`, `\0056`): el freno no sabe qué shell corre (T-1409)
      return [...new Set([t, decodificado, ...Object.values(escapesLeidos(t))])];
    }
    if (prog === 'printf') {
      let k = 0;
      if (args[0] !== undefined && pal(args[0]) === '-v') return null;            // asigna una variable: no imprime
      if (args[0] !== undefined && pal(args[0]) === '--') k = 1;
      if (args[k] === undefined) return null;
      const resto = args.slice(k + 1).flatMap(textos);
      // `%b` lee los escapes de su argumento, con las dos lecturas del octal (T-1409)
      return [...new Set(textos(args[k]).flatMap((f) => [printfOutput(f, resto, 'echo'), printfOutput(f, resto, 'printf')]))];
    }
    return null;
  };
  /** Lo que imprime un texto entero (el de un `<(…)` o un `$(…)`), si son `echo`/`printf`; null si no se puede saber. */
  const printedTextOf = (txt) => {
    const partes = [];
    for (const seg of sp.segmentos(txt, { keepSubst: true })) {
      const pp = sp.parseSimpleCommand(seg.texto);
      const i0 = programa(pp.words);
      const s = printedText(progDe(pp.words[i0]), pp.words.slice(i0 + 1));
      if (s) partes.push(s);
    }
    if (!partes.length) return null;
    return [...new Set([partes.map((s) => s[0]).join('\n'), partes.map((s) => s[s.length - 1]).join('\n')])];
  };
  /**
   * Lo que puede imprimir un texto de comando, entero: lo de cada `echo`/`printf` y el `<<<` de cada comando (`cat <<<
   * x`), y lo mismo dentro de sus sustituciones. Un texto vacío, sin nada que imprima a la vista.
   */
  const impresoDe = (txt, n = 0) => {
    const out = [];
    for (const seg of sp.segmentos(String(txt), { keepSubst: true })) {
      const pp = sp.parseSimpleCommand(seg.texto);
      const i0 = programa(pp.words);
      out.push(...(printedText(progDe(pp.words[i0]), pp.words.slice(i0 + 1)) || []));
      for (const red of pp.redirections) if (red.op === '<<<' && red.target !== null) out.push(...expandir(red.target).patterns.map(sp.patternToLiteral));
    }
    // el cuerpo de un heredoc del texto también puede salir impreso (`< <(cat <<EOF …)`)
    for (const h of sp.heredocs(String(txt))) out.push(String(h.cuerpo || ''));
    if (n < MAX_NESTING) for (const sub of sp.substitutions(String(txt))) out.push(...impresoDe(sub, n + 1));
    return out;
  };
  /**
   * Cada texto de comando con los campos de lo que imprime (lo parte el IFS: `< <(echo x:<nombre>)` con `IFS=:`). Se
   * calcula una vez, cuando la fuente aparece: no en cada `read` que la recibe.
   */
  // Un texto sin variables ni sustituciones imprime siempre lo mismo: se parte una vez, y cientos de `read` con la misma
  // fuente no gastan el presupuesto de expansiones (T-1383)
  const camposFijos = new Map();
  const conCampos = (ts) => ts.flatMap((t) => {
    const fijo = !/[$`]/.test(String(t));
    if (fijo && camposFijos.has(t)) return camposFijos.get(t);
    const r = [t, ...impresoDe(t).flatMap((x) => ecosDeCampos(x))];
    if (fijo) camposFijos.set(t, r);
    return r;
  });
  /**
   * Los campos de un heredoc que todavía no se leyó, guardados por heredoc y por el valor de las variables que usa:
   * muchos `read` antes del heredoc no lo vuelven a partir cada vez.
   */
  const camposDeHeredocs = new WeakMap();                // por heredoc: cada texto anidado tiene los suyos
  const ecosDeHeredoc = (h, i) => {
    const vars = variablesUsedIn(String(h.cuerpo));
    const clave = vars.length ? `${i}\0${vars.map((n) => `${n}=${JSON.stringify(ctx.substitutionsOf[n] || [])}${JSON.stringify(expandir(`"\${${n}}"`).patterns)}`).join('\0')}` : String(i);
    if (!camposDeHeredocs.has(h)) camposDeHeredocs.set(h, new Map());
    const deEste = camposDeHeredocs.get(h);
    if (!deEste.has(clave)) deEste.set(clave, ecos(h.cuerpo));
    return deEste.get(clave);
  };
  /** Las opciones de un shell: si trae `-c` (sola o junta: `-lc`, `-euo pipefail -c`), si lee la entrada (`-s`) y su operando. */
  const shellOptions = (args) => {
    let k = 0; let c = false; let s = false;
    while (k < args.length) {
      const a = pal(args[k]);
      if (a === '--' || a === '-') { k++; break; }
      if (a === '--rcfile' || a === '--init-file') { k += 2; continue; }
      if (/^--/.test(a)) { k++; continue; }
      if (/^[-+][A-Za-z]+$/.test(a)) {
        if (a[0] === '-' && a.includes('c')) c = true;
        if (a[0] === '-' && a.includes('s')) s = true;
        k += 1 + (a.slice(1).match(/[oO]/g) || []).length;                      // `-o <opción>`, `-euo pipefail`, `-O <shopt>`
        continue;
      }
      break;
    }
    return { c, s, k };
  };
  /**
   * El texto que este programa corre como SHELL, juzgado en la carpeta de este momento: `eval …`, `sh -c '…'` (cualquier
   * forma de banderas), `sh <(…)` / `source <(…)`, y lo que un shell lee de su entrada (`echo … | sh`, `sh <<< …`,
   * `sh < <(…)`). Un guion del disco (`bash x.sh`) no: es el límite dicho del AC 22b.
   * @param {object} ent `{ pp, tuberia }` del segmento, para la entrada estándar
   */
  function judgeShellText(prog, args, cwd, prof, ent) {
    // al tope de anidamiento el texto no se lee: indecidible si nombra el alcance, nada si no
    const correr = (txt) => {
      if (!String(txt).trim()) return null;
      return prof >= MAX_NESTING ? unreadTextVerdict(txt, cwd, NESTING_REASON) : texto(txt, cwd, prof + 1).veredicto;
    };
    if (prog === 'eval') return correr(args.map((raw) => scriptReadings(raw).join(' ')).join(' '));
    // `trap '<texto>' <señal>…`: el shell corre ese texto cuando llega la señal, y la de EXIT al terminar (T-1412). Se
    // juzga ahora y otra vez al final del texto que lo puso, con las variables y las funciones de entonces (hasta 16; las
    // de más, como un texto sin leer)
    if (prog === 'trap') {
      const i = args[0] !== undefined && pal(args[0]) === '--' ? 1 : 0;
      const h = args[i];
      if (h === undefined || args[i + 1] === undefined || /^-[lp]$/.test(pal(h)) || pal(h) === '-') return null;
      const trampas = ctx.trampas || (ctx.trampas = []);
      for (const t of scriptReadings(h)) {
        if (!String(t).trim()) continue;
        trampas.push({ t, cwd });
        const v = correr(t); if (v) return v;
      }
      return null;
    }
    const esShell = SHELLS.has(prog); const esSource = prog === 'source' || prog === '.';
    if (!esShell && !esSource) return null;
    let k = 0; let leeEntrada = false;
    if (esShell) {
      const o = shellOptions(args);
      if (o.c) {
        if (args[o.k] === undefined) return null;
        for (const t of scriptReadings(args[o.k])) { const v = correr(t); if (v) return v; }
        return null;
      }
      k = o.k; leeEntrada = o.s;
    } else if (args[0] !== undefined && pal(args[0]) === '--') k = 1;
    const operando = args[k];
    if (operando !== undefined && !leeEntrada) {
      const t = processSubstitutionText(operando);
      if (t !== null) {
        for (const s of (printedTextOf(t) || [])) { const v = correr(s); if (v) return v; }
        return null;
      }
      if (!/^(?:\/dev\/stdin|-)$/.test(pal(operando))) return null;              // un guion del disco (AC 22b)
    }
    if (esSource && operando === undefined) return null;
    const textos = [];
    for (const e of ((ent && ent.tuberia) || [])) { const s = printedText(e.prog, e.args); if (s) textos.push(...s); }
    for (const red of ((ent && ent.pp && ent.pp.redirections) || [])) {
      if (red.target === null || red.dup) continue;
      if (red.op === '<<<') textos.push(...scriptReadings(red.target, { hereString: true }));
      else if (red.op === '<') { const t = processSubstitutionText(red.target); if (t !== null) textos.push(...(printedTextOf(t) || [])); }
    }
    for (const t of textos) { const v = correr(t); if (v) return v; }
    return null;
  }

  /** `git diff|log|show … --output=<archivo>` escribe ese archivo (#22): los destinos, o [] si no hay. */
  const gitOutputTargets = (args) => {
    const out = [];
    for (let k = 0; k < args.length; k++) {
      const a = pal(args[k]);
      if (a === '--') break;
      if (a === '--output' && args[k + 1] !== undefined) out.push(args[++k]);
      else if (/^--output=/.test(a)) out.push(args[k].slice(args[k].indexOf('=') + 1));
    }
    return out;
  };

  /** Un comando simple. */
  const segmento = (pp, i0, prog, args, cwd, tuberia, prof) => {
    const cwdSeg = carpetaDeSegmento(prog, args, cwd);
    // TODAS las redirecciones de escritura, la haga quien la haga (AC 11; en zsh cada una es un destino real)
    for (const red of pp.redirections) {
      if (!red.write || red.target === null) continue;
      const v = juzgarPalabra(red.target, cwdSeg, ''); if (v) return v;
    }
    // Una asignación sola NO escribe (FP2, AC 16): su valor se juzga donde se USA (`rm "$F"`, V1). Lo que ejecuta una
    // sustitución dentro del valor ya se juzgó arriba, como cualquier comando.
    if (!prog) return null;
    const palabra = pp.words[i0];
    // una sustitución como PALABRA DE COMANDO (`$(echo rm -f …)`): lo que corre es su salida, con el resto de las palabras (#1)
    const sust = /^\$\(([\s\S]*)\)$/.exec(palabra) || /^`([\s\S]*)`$/.exec(palabra);
    if (sust) {
      const salidas = printedTextOf(sust[1]);
      if (salidas) {
        for (const s of salidas) {
          const t = `${s} ${args.join(' ')}`;
          const v = prof < MAX_NESTING ? texto(t, cwdSeg, prof + 1).veredicto : unreadTextVerdict(t, cwdSeg, NESTING_REASON);
          if (v) return v;
        }
        return null;
      }
    }
    // la palabra de comando que no se pudo leer (una subshell que el partidor no cortó, `time -p ( … )`, o una palabra
    // indecidible): si nombra el alcance, indecidible (repaso de seguridad: sólo se miraban los argumentos)
    if (isUncutSubshell(palabra)) {
      const v = unreadTextVerdict(palabra, cwdSeg, 'una subshell que el freno no supo separar del comando'); if (v) return v;
    }
    // el programa mismo, si ES un archivo protegido: el cuerpo de `xargs rm <<EOF` llega como comando
    const rProg = expandir(palabra);
    for (const p of rProg.patterns) {
      if (rProg.unknown && p === '*') continue;                                    // `$X` solo no es un nombre
      const v = veredicto(p, cwdSeg, false); if (v && v.tipo === 'archivo') return { motivo: motivoEscribe(v.ruta, palabra) };
    }
    if (rProg.undecidable) {
      for (const p of rProg.patterns) { const v = veredicto(p, cwdSeg, true); if (v && v.tipo === 'indecidible') return motivoIndecidible(palabra, rProg.reason); }
    }
    // el nombre del programa sale de una variable del comando (`F=rm; $F -rf …`, #21): se juzga con cada valor posible
    if (/\$/.test(palabra) && !rProg.unknown && !rProg.undecidable && rProg.patterns.every((p) => sp.patternIsLiteral(p))) {
      const progs = [...new Set(rProg.patterns.map((p) => sp.patternToLiteral(p).split('/').pop().toLowerCase()))].slice(0, 8);
      if (progs.length && !(progs.length === 1 && progs[0] === prog)) {
        for (const p2 of progs) { const v = judgeProgram(pp, i0, p2, args, cwdSeg, tuberia, prof); if (v) return v; }
        return null;
      }
    }
    return judgeProgram(pp, i0, prog, args, cwdSeg, tuberia, prof);
  };

  /** Lo que hace el programa de un comando simple (ya juzgadas las redirecciones y la palabra de comando). */
  function judgeProgram(pp, i0, prog, args, cwdSeg, tuberia, prof) {
    // un envoltorio de GNU parallel (`sem`, `env_parallel`, `parset`) se juzga además como un parallel, el `parset` sin
    // el nombre de su variable (T-1497); después sigue como el programa que es, como antes
    if (ENVOLTORIO_DE_PARALLEL.test(prog)) {
      const vE = judgeProgram(pp, i0, 'parallel', sinVariableDeParset(prog, args, pal), cwdSeg, tuberia, prof); if (vE) return vE;
    }
    // `for x in <palabras>` no escribe sus palabras: se las da a la variable del bucle, y se juzgan donde se usan
    // (`rm "$x"`). Por eso la variable se lleva sus valores y las sustituciones que los arman; lo que no se resuelve ya
    // queda desconocido (shell-parse, al aplicar las asignaciones)
    if ((prog === 'for' || prog === 'select') && /^[A-Za-z_]\w*$/.test(pal(args[0] || '')) && pal(args[1] || '') === 'in') {
      const nombre = pal(args[0]);
      const valores = [];
      const subs = [];
      let todoLeido = args.length > 2;
      for (const raw of args.slice(2)) {
        const r = expandir(raw);
        if (r.unknown || r.undecidable) todoLeido = false;
        valores.push(...r.patterns.filter((p) => !(r.unknown && p === '*')));
        subs.push(...sp.substitutions(raw), ...variablesUsedIn(raw).flatMap((n) => ctx.substitutionsOf[n] || []));
      }
      ctx.vars[nombre] = [...new Set([...[].concat(ctx.vars[nombre] || []), ...valores])];
      // Con todas las palabras leídas, la variable del bucle vale esas palabras y nada más. shell-parse la marca además
      // como desconocida al aplicar las asignaciones del segmento; esto lo deshace después de ese paso. Con una palabra
      // que no se lee (`$(ls)`, una variable sin valor), sigue desconocida y frena como antes.
      ctx.forLeido = todoLeido && valores.length && !subs.length ? { nombre, valores: [...new Set(valores)] } : null;
      if (subs.length) ctx.substitutionsOf[nombre] = juntarFuentes([...new Set([...(ctx.substitutionsOf[nombre] || []), ...subs])], 16);
      return null;
    }
    // lo que corre como shell: `eval`, `sh -c`, `sh <(…)`, `echo … | sh` (#1, #8, #9, #14)
    const vEj = judgeShellText(prog, args, cwdSeg, prof, { pp, tuberia }); if (vEj) return vEj;
    if (prog === 'git') for (const raw of gitOutputTargets(args)) { const v = juzgarPalabra(raw, cwdSeg, prog); if (v) return v; }
    // las asignaciones de adelante (`OUT=… node gen.js`, `env OUT=… node gen.js`) de un programa que NO es lector: el
    // programa las lee del entorno y puede escribir ahí (#18). Delante de un lector, o solas, no escriben (FP2).
    if (!esLector(prog, args)) {
      const delEnv = pp.words.slice(0, i0).filter((w, x, arr) => /^[A-Za-z_]\w*=/.test(pal(w)) && arr.slice(0, x).some((y) => progDe(y) === 'env'));
      for (const raw of [...pp.assignments.map((a) => a.raw), ...delEnv.map((w) => w.slice(w.indexOf('=') + 1))]) {
        const v = juzgarPalabra(raw, cwdSeg, prog, { assignment: true, unknownIsData: true }); if (v) return v;
      }
    }
    // `parallel` le da a un shell su comando, también entero en una palabra entre comillas (T-1307): cada lectura se juzga
    // como un texto de shell, y cada comando simple de ella con los datos de después del `:::`, como un `parallel` suelto
    if (prog === 'parallel') {
      const ws = args.map(pal);
      // las opciones que ESCRIBEN un archivo (el registro de trabajos y la carpeta de resultados, también con `=` y con
      // sus abreviaturas): su valor es un destino
      // `--tmpl`/`--template <plantilla>=<archivo>` (T-1381) escribe el archivo de después del `=`
      const escribe = (n) => n === 'jl' || (n.length >= 4 && 'joblog'.startsWith(n)) || (n.length >= 3 && 'results'.startsWith(n));
      const dePlantilla = (n) => n === 'tmpl' || (n.length >= 3 && 'template'.startsWith(n));
      for (let x = 0; x < ws.length && !SEPARADOR_DE_PARALLEL.test(ws[x]); x++) {
        const m = /^--([a-z]+)(?:=(.*))?$/.exec(ws[x]);
        if (!m || !(escribe(m[1]) || dePlantilla(m[1]))) continue;
        const valor = m[2] !== undefined ? m[2] : ws[x + 1];
        if (valor === undefined || valor === '') continue;
        // de una plantilla, lo de después de cada `=` (la plantilla, antes, sólo se lee); sin `=`, el valor entero
        const partes = valor.split('=');
        const destinos = dePlantilla(m[1]) && partes.length > 1 ? partes.map((_, x) => partes.slice(x).join('=')).slice(1).filter(Boolean) : [valor];
        const vj = juzgarXargs(['tee', ...destinos], cwdSeg, [], pp, prof, prog); if (vj) return vj;
      }
      // los datos de un archivo que es una sustitución (`-a <(…)`, `:::: <(…)`): lo que imprime le llega a cada comando
      // como por una tubería (T-1385), también a cada comando simple de sus lecturas, con sus reemplazos (T-1411)
      const deArchivo = args.flatMap((raw) => { const t = processSubstitutionText(raw); return t === null ? [] : pipeEntriesOf(t, cwdSeg); });
      const tuberiaP = [...tuberia, ...deArchivo];
      // un reemplazo que el freno no sabe calcular (`--rpl`, `{= … =}`, `--parens`, los de `--plus`) arma un nombre que no
      // está escrito: el comando entero, con sus datos y lo que le llega por la tubería, es un texto sin leer
      // Las opciones también le llegan por la variable PARALLEL: delante del comando, de una asignación anterior, detrás de
      // un envoltorio, de un shell de afuera o con un valor calculado. Si el comando entero la nombra, el freno no sabe
      // qué opciones trae. El texto sin leer es el comando entero (con sus heredocs y redirecciones), más las palabras
      // ya sin comillas y lo que le llega por la tubería.
      // (sin comillas, barras ni renglones continuados: `PARAL""LEL=…` y el nombre partido con una barra al final del
      // renglón son la misma variable)
      if (conReemplazoPropio(ws) || /(?<![\w$])PARALLEL(?!\w)/.test(cmd.replace(/\\\r?\n/g, '').replace(/['"\\]/g, ''))) {
        const porTuberia = tuberiaP.flatMap((e) => e.crudos.map((c) => pal(c.raw)));
        const v6 = unreadTextVerdict([cmd, ...ws, ...porTuberia].join(' '), cwdSeg, 'un reemplazo de parallel que el freno no sabe calcular');
        if (v6) return v6;
      }
      let sinComando = false;
      // los comandos simples se juzgan de a uno hasta 64 entre todas las lecturas; los de más, como un texto sin leer
      let quedan = 64;
      for (const l of lecturasDeParallel(ws)) {
        const cmd = ws.slice(l.ini, l.fin);
        if (!cmd.length) sinComando = true;
        // la carpeta de los trabajos (`--wd`): ahí corre el comando, también con los datos de una tubería o de `-a` (T-1411)
        const cwdL = carpetaDeParallel(ws.slice(0, l.ini), args.slice(0, l.ini), cwdSeg);
        // sin `-q` parallel junta las palabras con blancos; también se lee con cada palabra entera, como con `-q`
        // (`parallel bash -c "cd dir; rm x"`), para no leer menos de lo que leía el camino de siempre
        const citado = cmd.map((w) => citarParaShell(w)).join(' ');
        const textos = cmd.length ? (l.quote || cmd.length < 2 ? [l.quote ? citado : cmd.join(' ')] : [cmd.join(' '), citado])
          : ws.slice(l.fin + 1).filter((d) => !SEPARADOR_DE_PARALLEL.test(d));
        for (const txt of textos) {
          const v = prof < MAX_NESTING ? texto(txt, cwdL, prof + 1).veredicto : unreadTextVerdict(txt, cwdL, NESTING_REASON);
          if (v) return v;
          if (!cmd.length) continue;
          // los comandos simples del texto, con las sustituciones enteras (el destino `> $(echo {})` queda en su
          // redirección) y también los de adentro de cada sustitución (`echo "$(rm {})"`: el `rm {}` es un comando propio)
          const cortes = (t2, n) => [...sp.segmentos(t2, { keepSubst: true }),
            ...(n < MAX_NESTING ? sp.substitutions(t2).flatMap((x) => cortes(x, n + 1)) : [])];
          const simples = cortes(txt, 0);
          // más comandos de los que se juzgan de a uno: el texto entero con sus datos, como un texto sin leer
          if (simples.length > quedan) { const v4 = unreadTextVerdict([txt, ...ws.slice(l.fin)].join(' '), cwdL, 'un comando de parallel con demasiados comandos adentro'); if (v4) return v4; }
          const juzgados = simples.slice(0, Math.max(0, quedan)); quedan -= juzgados.length;
          // un `cd` del texto mueve la carpeta de los comandos que le siguen (`cd .tycon && rm {}`)
          let cwdTexto = cwdL;
          for (const s of juzgados) {
            const ppS = sp.parseSimpleCommand(s.texto);
            // también `pushd`, `builtin cd` y `command cd`; la carpeta que no se sabe (`cd -`, una variable, un dato de
            // parallel: `{}` o la marca de `-I`) deja el texto sin leer
            const iS = programa(ppS.words); const pS = progDe(ppS.words[iS]);
            if (CAMBIAN_CARPETA.has(pS)) {
              const destinos = ppS.words.slice(iS + 1).map(pal);
              const conMarca = ws.slice(0, l.ini).some(esMarcaDeDatos);
              const nueva = cwdTexto && !conMarca && !destinos.some((d) => d.includes('{')) ? nuevaCarpeta(pS, ppS.words.slice(iS + 1), cwdTexto) : null;
              if (nueva === null || !sp.patternIsLiteral(nueva)) {
                const v5 = unreadTextVerdict([txt, ...ws.slice(l.fin)].join(' '), cwdL, 'un comando de parallel que cambia de carpeta'); if (v5) return v5;
              } else cwdTexto = sp.patternToLiteral(nueva);
              continue;
            }
            // el destino de una escritura lo puede armar parallel con sus datos (`echo x > {}`, `f={}; … > "$f"`): se juzga
            // como lo que escribe un `tee` que recibe los datos
            const destinos = ppS.redirections.filter((r) => r.write && r.target !== null && !r.dup).map((r) => r.target);
            if (destinos.length) {
              const v3 = juzgarXargs(['tee', ...destinos, ...args.slice(l.fin)], cwdTexto, tuberiaP, pp, prof, prog);
              if (v3) return v3;
            }
            const palabras = ppS.words;
            if (!palabras.length) continue;
            const v2 = juzgarXargs([...palabras, ...args.slice(l.fin)], cwdTexto, tuberiaP, pp, prof, prog);
            if (v2) return v2;
          }
        }
      }
      // con los datos escritos, cada trabajo armado como lo arma parallel (T-1382, T-1385)
      const vC = juzgarParallelConcreto(args, ws, cwdSeg, prof, tuberia, pp); if (vC) return vC;
      // los datos de `-a <(…)` también con el comando entero, en la carpeta de sus trabajos
      if (deArchivo.length) {
        for (const l of lecturasDeParallel(ws)) {
          if (l.ini >= l.fin) continue;
          const cwdA = carpetaDeParallel(ws.slice(0, l.ini), args.slice(0, l.ini), cwdSeg);
          const vA = juzgarXargs(args.slice(l.ini, l.fin), cwdA, tuberiaP, pp, prof, prog); if (vA) return vA;
        }
      }
      // las lecturas cubren cada forma de leer sus opciones: el comando entre comillas no es un programa con ese nombre.
      // Sin comando, cada dato es un comando, y con la marca de `-I` (`-I% rm dir/%`) los datos se pegan al comando:
      // además se juzga como siempre (`parallel ::: $(… | sed 's/^/rm /')`)
      const conMarcaDeDatos = ws.some(esMarcaDeDatos);
      // otro separador de datos (una opción que empieza con `arg`): el freno no sabe dónde empiezan, se juzga además como siempre
      const otroSeparador = ws.some((o) => /^--arg/.test(o));
      if (!sinComando && !conMarcaDeDatos && !otroSeparador) return null;
      // el camino de siempre no sabe saltar el valor de otras opciones (`-j 2 -I% rm dir/%`): también se le da cada
      // comando con sólo la marca delante (`-kI%` como `-I%`), sin las opciones que el freno ya leyó
      if (conMarcaDeDatos) {
        for (const l of lecturasDeParallel(ws)) {
          if (l.ini >= l.fin) continue;
          const marcas = [];
          for (let x = 0; x < l.ini; x++) {
            const o = ws[x];
            if (!esMarcaDeDatos(o)) continue;
            const corta = /^-[^-]/.test(o) ? '-' + o.slice(o.search(/[IJi]/)) : o;
            marcas.push(corta);
            if ((corta === '-I' || corta === '-J') && x + 1 < l.ini) marcas.push(args[x + 1]);
          }
          const vm = juzgarXargs([...marcas, ...args.slice(l.ini)], cwdSeg, tuberia, pp, prof, prog);
          if (vm) return vm;
        }
      }
    }
    if (prog === 'xargs' || prog === 'gxargs' || prog === 'parallel') return juzgarXargs(args, cwdSeg, tuberia, pp, prof, prog);
    if (prog === 'find') return juzgarFind(args, cwdSeg, prof, null);
    if ((prog === 'sed' || prog === 'gsed') && !args.some((a) => SED_EN_SITIO.test(pal(a)))) {
      for (const raw of programaDeSed(args)) { const v = juzgarPalabra(raw, cwdSeg, prog); if (v) return v; }
      return null;                                                                  // sus archivos sólo se leen
    }
    if (esLector(prog, args)) return null;
    // un intérprete que corre un guion del disco escrito tal cual (`node scripts/x.js …`), no un programa en línea
    // que ya estaba en el disco y no en la carpeta temporal: uno recién hecho puede correr lo que recibe
    const guionDelDisco = (g) => {
      if (cwdSeg === null && !path.isAbsolute(g)) return false;
      const abs = path.resolve(cwdSeg || '/', g.replace(/^~(?=\/)/, os.homedir()));
      try { return fs.statSync(abs).isFile() && !guionRecienHecho(abs); } catch { return false; }
    };
    const deGuion = INTERPRETE_DE_PROGRAMA.test(prog) && args.length > 0 && /^[\w./~@+-]+$/.test(pal(args[0])) && !pal(args[0]).startsWith('-')
      && guionDelDisco(pal(args[0])) ? { datoDeGuion: true } : undefined;
    for (const raw of args) {
      const v = juzgarPalabra(raw, cwdSeg, prog, deGuion); if (v) return v;
      const m = /^--?[A-Za-z][\w-]*=([\s\S]+)$/.exec(raw);                           // `--out=<ruta>`
      if (m) { const v2 = juzgarPalabra(m[1], cwdSeg, prog, deGuion); if (v2) return v2; }
    }
    return null;
  }

  /**
   * Los heredocs de un texto, en orden, con si su cuerpo corre como shell (`heredocAlimentaShell`). `sinHeredocs` deja una
   * marca por cada uno en la línea del `<<`: el recorrido juzga cada cuerpo de shell al llegar a su marca, con la carpeta
   * de ese momento (#40); `sig` es el próximo por consumir.
   */
  const heredocsOf = (doc) => {
    const lista = [];
    let partesDoc = null; let varsDoc = null;
    for (const h of sp.heredocs(doc)) {
      if (partesDoc === null) { partesDoc = sp.segmentos(doc); varsDoc = sp.variablesDelComando(doc); }
      lista.push({ cuerpo: h.cuerpo, shell: heredocAlimentaShell(doc, h.indice, partesDoc, sp.tokens, sp.PREFIJOS, varsDoc, sp.expandir) });
    }
    return { lista, sig: 0 };
  };

  /**
   * Un texto de shell entero: segmento por segmento, con la carpeta, las variables y la tubería. `doc`: los heredocs del
   * texto de shell al que pertenece (el mismo para sus sustituciones; uno nuevo para un guion que corre otro shell).
   */
  /**
   * Los trabajos de un `parallel` con sus datos escritos tal cual después de `:::` (T-1382, T-1385): cada uno armado como
   * lo arma parallel —el dato en `{}`, `{.}`, `{/}`, `{//}`, `{/.}`, `{n}` (con `--colsep`, la columna; sin, la fuente),
   * en la marca de `-I`, o al final si no hay ninguna; la carpeta de `--wd`— y juzgado como un texto de shell. Lo juzga
   * además de lo de siempre: sólo puede frenar más. Un reemplazo que no conoce (`{= … =}`, `--rpl`, `{1.}`) se lee con el
   * dato entero. Datos que no se saben (`::::`, `-a`, una sustitución) o más de 64 trabajos: no arma nada.
   */
  /**
   * La carpeta en que corren los trabajos de un `parallel` (`--wd`, `--workdir` y sus abreviaturas, entre sus opciones
   * `wsO`/`argsO`): la de `cwd` si no la cambia; null (desconocida) si no se sabe (`...`, un reemplazo, una variable).
   */
  const carpetaDeParallel = (wsO, argsO, cwd) => {
    for (let x = 0; x < wsO.length; x++) {
      const m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(wsO[x]);
      if (!m || !(m[1] === 'wd' || (m[1].length >= 2 && 'workdir'.startsWith(m[1])))) continue;
      const raw = m[2] !== undefined ? String(argsO[x]).slice(String(argsO[x]).indexOf('=') + 1) : argsO[x + 1];
      if (raw === undefined || pal(raw) === '...' || pal(raw).includes('{')) return null;
      const n = nuevaCarpeta('cd', [raw], cwd);
      return n !== null && sp.patternIsLiteral(n) ? sp.patternToLiteral(n) : null;
    }
    return cwd;
  };
  const juzgarParallelConcreto = (args, ws, cwd, prof, tuberia = [], pp = null) => {
    const conSeparador = ws.findIndex((w) => SEPARADOR_DE_PARALLEL.test(w));
    // lo que pasa un tope no se descarta: se juzga como un texto sin leer (T-1413)
    if (prof >= MAX_NESTING) return unreadTextVerdict(ws.join(' '), cwd, NESTING_REASON);
    // hasta dónde llegan las opciones y el comando: el primer separador, o todas las palabras
    const sep = conSeparador < 0 ? ws.length : conSeparador;
    // las fuentes de datos: cada `:::` abre una, `:::+` se une a la anterior; `::::` es un archivo que no se lee
    const fuentes = [];
    // Sin separador, los datos llegan por la entrada (T-1509): un renglón por trabajo, si están escritos en el comando
    // (el `echo` o el `printf` de justo delante en la tubería, o un `<<<`). De otra entrada no se arma nada.
    if (conSeparador < 0) {
      const previo = tuberia.length ? tuberia[tuberia.length - 1] : null;
      const impresos = previo ? (printedText(previo.prog, previo.args) || []) : [];
      for (const red of (pp ? pp.redirections : [])) {
        if (red.op !== '<<<' || red.target === null || red.dup) continue;
        const e = expandir(red.target, { hereString: true });
        if (e && e.patterns && e.patterns.length && e.patterns.every((q) => sp.patternIsLiteral(q))) impresos.push(...e.patterns.map((q) => sp.patternToLiteral(q)));
      }
      // un heredoc del comando, directo o por un `cat` de delante: cualquiera puede ser la entrada (cuenta de más)
      for (const h of sp.heredocs(cmd)) if (h.cuerpo) impresos.push(String(h.cuerpo));
      // cada texto impreso es una lectura posible de la entrada (con los escapes leídos y sin leer): una fuente por lectura
      // Los renglones de más no se descartan: van en tandas de 60 (entran grupos de a 2, 3, 4, 5 y 6), hasta 16 lecturas
      // y 600 renglones por lectura.
      // Con otro separador de datos (`-d ,`, `-d' '`, la larga que empieza con `del`), cada pedazo es un dato: la entrada
      // se lee también partida por él, además de por renglones.
      const separadores = [];
      const conEscapesLeidos = (s) => String(s).replace(/\\([tnr0\\])/g, (_, c) => ({ t: '\t', n: '\n', r: '\r', 0: '\0', '\\': '\\' }[c]));
      // cada palabra se lee como la lee el shell y también sin sus comillas, con las barras (`-d '\t'`)
      const sinComillasConBarras = (raw) => String(raw === undefined ? '' : raw).replace(/\$?['"]/g, '');
      for (const palabras of [ws.slice(0, sep), args.slice(0, sep).map(sinComillasConBarras)]) {
        for (let x = 0; x < palabras.length; x++) {
          const o = palabras[x];
          const larga = /^--([a-z-]+)(?:=([\s\S]*))?$/i.exec(o);
          let valor;
          if (larga) { if (larga[1].length >= 3 && 'delimiter'.startsWith(larga[1].toLowerCase())) valor = larga[2] !== undefined ? larga[2] : palabras[x + 1]; }
          else if (/^-[^-]/.test(o)) {
            for (let j = 1; j < o.length; j++) {
              if (o[j] === 'd') { valor = j + 1 < o.length ? o.slice(j + 1) : palabras[x + 1]; break; }
              if (PARALLEL_CORTAS_CON_VALOR.has(o[j])) break;
            }
          }
          if (valor === undefined || valor === '') continue;
          // el separador y el texto, tal cual y con sus escapes leídos (`-d '\t'` con un `printf 'a\tb'`)
          separadores.push(String(valor), conEscapesLeidos(valor));
        }
      }
      const partidos = [];
      for (const txt of new Set(impresos.flatMap((t) => [String(t), conEscapesLeidos(t)]))) {
        for (const s of new Set(separadores)) if (s && txt.includes(s)) partidos.push(txt.split(s).map((p) => p.replace(/^[\r\n]+|[\r\n]+$/g, '')).join('\n'));
      }
      impresos.push(...partidos);
      for (const txt of [...new Set(impresos)].slice(0, 16)) {
        const todos = String(txt).split(/[\n\0]/).map((r) => r.replace(/\r$/, '')).filter(Boolean).slice(0, 600);
        for (let d = 0; d < todos.length; d += 60) {
          // sin tiempo no se arma más: lo que falta quedó sin leer, y el freno no deja pasar el comando
          if (vencido()) { sinJuzgar('los comandos que arma un parallel'); return null; }
          const vals = todos.slice(d, d + 60);
          const v = juzgarParallelConcreto([...args, ':::', ...vals.map((r) => citarParaShell(r))], [...ws, ':::', ...vals], cwd, prof);
          if (v) return v;
        }
      }
      return null;
    }
    for (let x = sep; x < ws.length;) {
      const s0 = ws[x];
      if (!SEPARADOR_DE_PARALLEL.test(s0)) return null;
      const vals = [];
      let y = x + 1;
      // de un archivo de datos (`::::`) no se sabe qué trae: cada archivo es una fuente con un dato que no nombra nada,
      // para que las otras fuentes se sigan armando en su posición
      if (s0.startsWith('::::')) {
        for (; y < ws.length && !SEPARADOR_DE_PARALLEL.test(ws[y]); y++) fuentes.push({ vals: ['dato-de-archivo'], unida: false });
        if (y === x + 1) return null;
        x = y;
        continue;
      }
      for (; y < ws.length && !SEPARADOR_DE_PARALLEL.test(ws[y]); y++) {
        const e = expandir(args[y]);
        const pats = e && e.patterns ? e.patterns : [];
        if (!pats.length || !pats.every((q) => sp.patternIsLiteral(q))) return null;
        vals.push(...pats.map((q) => sp.patternToLiteral(q)));
      }
      fuentes.push({ vals, unida: s0.endsWith('+') && fuentes.length > 0 });
      x = y;
    }
    if (!fuentes.length || fuentes.some((f) => !f.vals.length)) return null;
    // los trabajos: el producto de las fuentes, salvo las unidas, que van de a pares con la anterior
    let trabajos = [[]];
    for (const f of fuentes) {
      if (f.unida) { trabajos = trabajos.map((t, i) => [...t, f.vals[i % f.vals.length]]); continue; }
      const nuevo = [];
      for (const t of trabajos) for (const v of f.vals) { nuevo.push([...t, v]); if (nuevo.length > 64) return unreadTextVerdict(ws.join(' '), cwd, 'un parallel con más de 64 trabajos'); }
      trabajos = nuevo;
    }
    // las opciones que cambian cómo se arma el trabajo
    let marca = null; let colsep = null; let wd = null; const plantillas = [];
    for (let x = 0; x < sep; x++) {
      const o = ws[x];
      const larga = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(o);
      const valor = () => (larga && larga[2] !== undefined ? larga[2] : ws[x + 1]);
      if (larga) {
        const n = larga[1];
        if (n.length >= 2 && 'workdir'.startsWith(n) || n === 'wd') wd = valor();
        else if (n.length >= 3 && 'colsep'.startsWith(n)) colsep = valor();
        else if (n.length >= 2 && 'replace'.startsWith(n)) marca = larga[2] !== undefined ? (larga[2] || '{}') : '{}';
        else if (n === 'tmpl' || (n.length >= 3 && 'template'.startsWith(n))) { const v = valor(); if (v) plantillas.push(v); }
        continue;
      }
      if (/^-[^-]/.test(o)) {
        for (let j = 1; j < o.length; j++) {
          const l = o[j];
          if (l === 'I' || l === 'J') { marca = j + 1 < o.length ? o.slice(j + 1) : ws[x + 1]; break; }
          if (l === 'i') { marca = o.slice(j + 1) || '{}'; break; }
          if (l === 'C') { colsep = j + 1 < o.length ? o.slice(j + 1) : ws[x + 1]; break; }
          if (PARALLEL_CORTAS_CON_VALOR.has(l)) break;
        }
      }
    }
    const partir = (v) => {
      if (colsep === null || colsep === undefined) return [v];
      try { return v.split(new RegExp(colsep)); } catch { return v.split(colsep); }
    };
    const sinExt = (v) => v.replace(/\.[^./]*$/, '');
    const base = (v) => v.replace(/\/+$/, '').replace(/^.*\//, '');
    const dir = (v) => (v.includes('/') ? v.replace(/\/[^/]*$/, '') || '/' : '.');
    // el dato que va en un reemplazo: `{}`, `{.}`, `{/}`, `{//}`, `{/.}`, `{n…}`; uno que no conoce, el dato entero
    const reemplazo = (cuerpo, t) => {
      const cols = t.length > 1 ? t : partir(t[0]);
      const todo = t.join(' ');
      const m = REEMPLAZO_CONOCIDO.exec(cuerpo);
      if (!m) return todo;
      const v = m[1] ? (cols[Number(m[1]) - 1] !== undefined ? cols[Number(m[1]) - 1] : '') : todo;
      return m[2] === '.' ? sinExt(v) : m[2] === '/' ? base(v) : m[2] === '//' ? dir(v) : m[2] === '/.' ? sinExt(base(v)) : v;
    };
    // Lo mismo, contando como cuenta parallel (T-1509): las columnas de todas las fuentes en fila, la posición negativa
    // desde el final (`{-1}` es la última) y, sin posición, cada dato como una palabra aparte
    const POSICION = /^(-?\d+)?(\.|\/|\/\/|\/\.)?$/;
    const reemplazoPorPosicion = (cuerpo, t, c) => {
      const cols = colsep === null || colsep === undefined ? t : t.flatMap(partir);
      const m = POSICION.exec(cuerpo);
      if (!m) return cols.map(c).join(' ');
      const mod = (v) => (m[2] === '.' ? sinExt(v) : m[2] === '/' ? base(v) : m[2] === '//' ? dir(v) : m[2] === '/.' ? sinExt(base(v)) : v);
      if (!m[1]) return cols.map((v) => c(mod(v))).join(' ');
      const n = Number(m[1]);
      const v = n > 0 ? cols[n - 1] : n < 0 ? cols[cols.length + n] : undefined;
      return c(mod(v === undefined ? '' : v));
    };
    // Los datos agrupados de a varios por trabajo (`-N2`, `-n 2`, `-L2`, `-l2`, las largas que empiezan con `max-`): cada
    // grupo es un trabajo con sus datos en fila. Con `-X`, `-m` o `--xargs`, todos los datos en un solo trabajo.
    const tamanos = new Set(); let todosJuntos = false;
    const grupoDe = (v) => { const k = Number(v); if (Number.isInteger(k) && k > 1 && k <= 64) tamanos.add(k); };
    // sólo las opciones de parallel, no las del comando que corre (`grep -n2`)
    const finDeOpciones = Math.min(sep, Math.max(0, ...lecturasDeParallel(ws).map((l) => l.ini)));
    for (let x = 0; x < finDeOpciones; x++) {
      const o = ws[x];
      const larga = /^--([a-z-]+)(?:=([\s\S]*))?$/i.exec(o);
      if (larga) {
        const n = larga[1].toLowerCase();
        if (n.startsWith('max-')) grupoDe(larga[2] !== undefined ? larga[2] : ws[x + 1]);
        else if (n.length >= 2 && 'xargs'.startsWith(n)) todosJuntos = true;
        continue;
      }
      if (!/^-[^-]/.test(o)) continue;
      for (let j = 1; j < o.length; j++) {
        const l = o[j];
        if (l === 'N' || l === 'n' || l === 'L') { grupoDe(j + 1 < o.length ? o.slice(j + 1) : ws[x + 1]); break; }
        if (l === 'l' && /^\d+$/.test(o.slice(j + 1))) { grupoDe(o.slice(j + 1)); break; }
        if (l === 'X' || l === 'm') { todosJuntos = true; continue; }
        if (PARALLEL_CORTAS_CON_VALOR.has(l)) break;
      }
    }
    const agrupados = [];
    for (const k of tamanos) for (let x = 0; x < trabajos.length; x += k) agrupados.push(trabajos.slice(x, x + k).flat());
    if (todosJuntos) agrupados.push(trabajos.flat());
    const RE = /\{(=[\s\S]*?=|[^{}\s]*)\}/g;
    // el archivo que escribe `--tmpl <plantilla>=<archivo>`, armado con el dato de cada trabajo (T-1411), en la carpeta de
    // los trabajos y en la de afuera; con `porPosicion`, contando como cuenta parallel (`-N2 --tmpl x={2}`)
    const deLasPlantillas = (lista, porPosicion) => {
      const out = [];
      for (const t of lista) {
        const armado = (w) => String(w).replace(RE, (_, cuerpo) => (porPosicion ? reemplazoPorPosicion(cuerpo, t, (x) => x) : reemplazo(cuerpo, t)));
        for (const v of plantillas) {
          const partes = v.split('=');
          for (let x = 1; x < partes.length; x++) {
            const destino = armado(partes.slice(x).join('='));
            if (!destino) continue;
            out.push(`tee ${citarParaShell(destino)}`);
            if (wd) out.push(`cd ${citarParaShell(armado(wd))} && tee ${citarParaShell(destino)}`);
          }
        }
      }
      return out;
    };
    const dePlantillas = plantillas.length ? deLasPlantillas(trabajos, false) : [];
    // `porPosicion`: con la cuenta de parallel (T-1509); sin él, como se armaba siempre
    const armar = (lista, porPosicion) => {
      const veredictos = [];
      for (const l of lecturasDeParallel(ws)) {
        const cmd = ws.slice(l.ini, l.fin);
        if (!cmd.length) continue;
        for (const t of lista) {
          // con la marca de -I sólo cuenta la marca; sin ella, los reemplazos de `{…}`; sin ninguno, el dato va al final
          const pon = (w, citar) => {
            const c = (x) => (citar ? citarParaShell(x) : x);
            if (marca !== null && marca !== '{}') return w.split(marca).join(porPosicion ? t.map(c).join(' ') : c(t.join(' ')));
            return w.replace(RE, (_, cuerpo) => (porPosicion ? reemplazoPorPosicion(cuerpo, t, c) : c(reemplazo(cuerpo, t))));
          };
          const hay = cmd.some((w) => (marca !== null && marca !== '{}' ? w.includes(marca) : RE.test(w)));
          RE.lastIndex = 0;
          const cola = hay ? '' : ' ' + t.map((v) => citarParaShell(v)).join(' ');
          const enWd = wd ? `cd ${citarParaShell(pon(wd, false))} && ` : '';
          // sin -q parallel junta las palabras con blancos; también se lee con cada palabra entera, como con -q
          const textos = l.quote ? [cmd.map((w) => citarParaShell(pon(w, false))).join(' ')]
            : [cmd.map((w) => pon(w, true)).join(' '), cmd.map((w) => citarParaShell(pon(w, false))).join(' ')];
          for (const txt of new Set(textos)) veredictos.push(enWd + txt + cola);
        }
      }
      return [...new Set(veredictos)];
    };
    // lo de siempre primero y entero; lo que suma la cuenta por posición y los grupos, después y con su propio tope
    const deSiempre = [...new Set([...dePlantillas, ...armar(trabajos, false)])];
    const yaVistos = new Set(deSiempre);
    const dePlantillasPorPosicion = plantillas.length ? [...deLasPlantillas(agrupados, true), ...deLasPlantillas(trabajos, true)] : [];
    const dePosicion = [...new Set([...dePlantillasPorPosicion, ...armar(agrupados, true), ...armar(trabajos, true)])].filter((txt) => !yaVistos.has(txt));
    const unicos = [...deSiempre.slice(128), ...dePosicion.slice(128)];
    for (const txt of deSiempre.slice(0, 128)) {
      const v = texto(txt, cwd, prof + 1).veredicto;
      if (v) return v;
    }
    for (const txt of dePosicion.slice(0, 128)) {
      if (vencido()) { sinJuzgar('los comandos que arma un parallel'); return null; }
      const v = texto(txt, cwd, prof + 1).veredicto;
      if (v) return v;
    }
    // los de más de 128, como un texto sin leer (T-1413)
    if (unicos.length) return unreadTextVerdict(unicos.join('\n'), cwd, 'un parallel con más de 128 comandos armados');
    return null;
  };
  // El texto de un shell hijo que recibe una tubería (`… | bash -c '…'`) corre en otro proceso: lo que asigna (su `read`)
  // no queda en el shell de afuera
  const texto = (txt, cwd0, prof, doc) => {
    // las funciones que ve un texto son las suyas y las de los que lo encierran: al salir, vuelven las de afuera (T-1412)
    const funcionesAntes = ctx.funciones;
    try {
      if (!ctx.entradaHeredada) return textoDeShell(txt, cwd0, prof, doc);
      const copia = { s: { ...ctx.substitutionsOf }, v: { ...ctx.vars } };
      try { return textoDeShell(txt, cwd0, prof, doc); } finally { ctx.substitutionsOf = copia.s; ctx.vars = copia.v; }
    } finally { ctx.funciones = funcionesAntes; }
  };
  const textoDeShell = (txt, cwd0, prof, doc) => {
    const propio = !doc;
    if (propio) doc = heredocsOf(txt);
    let cwd = cwd0;
    const segs = sp.segmentos(txt, { keepSubst: true });
    const parsed = segs.map((s) => sp.parseSimpleCommand(s.texto));
    // un comando que cambia cómo el shell lee las palabras vuelve indecidible todo lo que está en alcance (AC 6)
    if (parsed.some((x) => sp.changesShellOptions(x))) ctx.shellOptionsChanged = true;
    let tuberia = [];
    let tuberiaTextos = [];
    // la entrada que le llega a este texto de afuera, si es el de un shell que recibe una tubería (se lee una vez)
    let entradaViva = ctx.entradaHeredada || [];
    // (la de afuera también le llega a un xargs que no está detrás de una tubería: `f() { xargs rm; }; … | f`, T-1412)
    const entradaDeAfuera = entradaViva;
    ctx.entradaHeredada = null;
    let porExec = [];
    // las funciones de este texto y las de los textos que lo encierran (`$(f)`, `g() { f; }`, T-1412)
    const funciones = unirFunciones(ctx.funciones, cuerposDeFunciones(txt));
    ctx.funciones = funciones;
    // las trampas que pone este texto (ver `judgeShellText`)
    const trampasAntes = (ctx.trampas || (ctx.trampas = [])).length;
    // dónde empieza cada segmento en el texto que lee el partidor: una definición es el nombre seguido de `()`
    const base = funciones.size ? sp.sinHeredocs(txt) : '';
    const posiciones = [];
    // (fuera de comillas y de comentarios, y al empezar una palabra: `# luego f() borra` y `echo "f()"` no son definiciones)
    const fueraDeBase = funciones.size ? sp.posicionesFueraDeComillas(base) : null;
    const dondeEmpieza = (t, desde) => {
      for (let q = base.indexOf(t, desde); q >= 0; q = base.indexOf(t, q + 1)) {
        if (fueraDeBase(q) && !fueraDeBase.esComentario(q) && (q === 0 || /[\s;&|(){}!]/.test(base[q - 1]))) return q;
      }
      return -1;
    };
    if (funciones.size) { let cursor = 0; for (const sg of segs) { const q = dondeEmpieza(sg.texto, cursor); posiciones.push(q); if (q >= 0) cursor = q + sg.texto.length; } }
    for (let k = 0; k < segs.length; k++) {
      const pp = parsed[k];
      // las marcas de heredoc no son palabras del comando: cada una es el cuerpo de un heredoc de este texto
      const marcas = pp.words.filter((w) => w === HEREDOC_MARK).length;
      if (marcas) pp.words = pp.words.filter((w) => w !== HEREDOC_MARK);
      // `${!g}` con `g` de valor conocido es la variable que nombra ese valor (`g=f; rm "${!g}"`, T-1385)
      const indirecta = (w) => String(w).replace(/\$\{!([A-Za-z_]\w*)\}/g, (todo, n) => {
        const v = [].concat(ctx.vars[n] === undefined ? [] : ctx.vars[n]);
        // si `g` también sale de una sustitución, un `read` o un `printf -v`, su valor no es seguro: queda como estaba
        const seguro = !(ctx.substitutionsOf[n] || []).length;
        // también un elemento de un arreglo (`g='a[0]'`, T-1410); el valor es un patrón: sus corchetes van escapados
        const lit = v.length === 1 && sp.patternIsLiteral(String(v[0])) ? sp.patternToLiteral(String(v[0])) : null;
        return seguro && lit !== null && /^[A-Za-z_]\w*(?:\[[^\]\s]*\])?$/.test(lit) ? `\${${lit}}` : todo;
      });
      if (pp.words.some((w) => String(w).includes('${!'))) pp.words = pp.words.map(indirecta);
      const i0 = programa(pp.words); const prog = progDe(pp.words[i0]);
      const args = pp.words.slice(i0 + 1);
      // lo que corre adentro de una sustitución también es un comando, y sus escrituras se juzgan
      // (al tope de anidamiento no se lee: indecidible si nombra el alcance)
      const adentro = (t, c, d) => (prof < MAX_NESTING ? texto(t, c, prof + 1, d).veredicto : unreadTextVerdict(t, c, NESTING_REASON));
      // los heredocs desde acá: los de este comando, también los de sus sustituciones (`read f < <(cat <<EOF …)`)
      const sigAntes = doc.sig;
      for (const sub of sp.substitutions(segs[k].texto)) { const v = adentro(sub, cwd, doc); if (v) return { veredicto: v }; }
      // el cuerpo de un heredoc que corre un shell, acá y con esta carpeta
      const cuerposAca = [];
      for (let x = 0; x < marcas; x++) {
        const h = doc.lista[doc.sig++];
        if (h) cuerposAca.push(h.cuerpo);
        if (h && h.shell) { const v = adentro(h.cuerpo, carpetaDeSegmento(prog, args, cwd)); if (v) return { veredicto: v }; }
      }
      // un `<&3` lee lo que dejó abierto un `exec` o un `coproc` (`exec 3< <(…); xargs rm <&3`, T-1385)
      // (también con el número en una variable: `<&${C[0]}` de un `coproc C`, T-1410)
      const deDescriptor = pp.redirections.some((r) => r.op === '<&' && ((r.dup && /^\d+$/.test(String(r.target || '')) && r.target !== '0') || /\$/.test(String(r.target || ''))))
        ? porExec.flatMap((t) => pipeEntriesOf(t, cwd)) : [];
      // un shell que recibe la tubería (`… | bash -c 'read y; rm "$y"'`): su primer texto lee esa entrada (T-1385)
      ctx.entradaHeredada = k && segs[k - 1].sep === '|' ? [...tuberiaTextos, ...(deDescriptor.length ? porExec : [])] : null;
      // la llamada a una función que define este texto corre su cuerpo con las variables de ahora, no las de cuando se
      // definió (`f() { rm "$L"; }; L=$(git ls-files …); f`, T-1385). Una definición es el nombre seguido de `()` en el
      // texto, o `function f`: `( f )` y `{ f; }` son llamadas (T-1412)
      const definicion = !!(pp.words.length && pal(pp.words[0]) === 'function') || (() => {
        const q = posiciones[k];
        return q !== undefined && q >= 0 && /^[ \t]*\(\s*\)/.test(base.slice(q + segs[k].texto.length, q + segs[k].texto.length + 32));
      })();
      const llamada = !!prog && funciones.has(prog) && !definicion;
      // El cuerpo se juzga sin tocar las variables de afuera: la función puede correr en otro proceso (`f | cat`, `( f )`,
      // `f &`, `f() ( … )`), no correr (`false && f`) o asignar con `local`; lo que asigna no le cambia el valor a quien la llama
      if (llamada) {
        // lo que le llega a la llamada por `<<<`, `< <(…)` o un heredoc lo lee el cuerpo (`f <<< …` con un `read`, T-1412)
        const deLaLlamada = [...conCampos(entradasDeLectura(pp, segs, parsed, k)), ...cuerposAca.flatMap((t) => ecos(t))];
        if (deLaLlamada.length) ctx.entradaHeredada = [...(ctx.entradaHeredada || []), ...deLaLlamada];
        const copia = { s: { ...ctx.substitutionsOf }, v: { ...ctx.vars }, a: copiaDe(ctx.arrays) };
        const cuerpo = funciones.get(prog);
        // la misma función con las mismas variables, la misma carpeta y la misma entrada ya se juzgó (y pasó, si no el
        // comando ya estaba frenado): no se juzga otra vez. Corta la recursión (`f() { f; }`) y las llamadas repetidas
        const clave = JSON.stringify([prog, cuerpo, cwd, ctx.vars, ctx.arrays || {}, ctx.substitutionsOf, ctx.entradaHeredada || []]);
        const juzgadas = ctx.llamadasJuzgadas || (ctx.llamadasJuzgadas = new Set());
        if (juzgadas.has(clave)) ctx.entradaHeredada = null;
        else {
          juzgadas.add(clave);
          // más de 64 llamadas distintas en un comando, o una función de más de las que se leen: el cuerpo es un texto
          // sin leer (T-1413)
          let v;
          try {
            v = juzgadas.size > 64 ? unreadTextVerdict(cuerpo, cwd, 'más llamadas a funciones de las que el freno lee') : adentro(cuerpo, cwd);
          } finally { ctx.substitutionsOf = copia.s; ctx.vars = copia.v; ctx.arrays = copia.a; }
          if (v) return { veredicto: v };
        }
        // una función de más de las que se leen: el resto del texto desde la primera de ésas, como un texto sin leer
        const restos = ctx.restosJuzgados || (ctx.restosJuzgados = new Set());
        if (funciones.sinLeer.has(prog) && funciones.resto && !restos.has(funciones.resto)) {
          restos.add(funciones.resto);
          const v = unreadTextVerdict(funciones.resto, cwd, 'una función de más de las que el freno lee');
          if (v) return { veredicto: v };
        }
      }
      if (CAMBIAN_CARPETA.has(prog)) cwd = nuevaCarpeta(prog, args, cwd);
      else {
        ctx.forLeido = null;
        // un xargs o un parallel sin tubería propia lee la entrada que le llega a este texto de afuera (T-1412)
        const deAfuera = !tuberia.length && entradaDeAfuera.length && /^(?:g?xargs|parallel)$/.test(prog) ? entradaDeAfuera.flatMap((t) => pipeEntriesOf(t, cwd)) : [];
        const v = segmento(pp, i0, prog, args, cwd, [...tuberia, ...deDescriptor, ...deAfuera], prof); if (v) return { veredicto: v };
      }
      ctx.entradaHeredada = null;
      // de qué sustituciones sale cada variable (#5): las suyas y las de las variables que copia, leídas antes de asignar
      const subsDe = pp.assignments.map((a) => [...sp.substitutions(a.raw), ...variablesUsedIn(a.raw).flatMap((n) => ctx.substitutionsOf[n] || [])]);
      // una variable de sólo lectura no se reasigna: la asignación falla y el comando sigue
      if (prog === 'readonly' || (/^(declare|typeset|local|export)$/.test(prog) && args.some((a) => /^-[A-Za-z]*r/.test(pal(a))))) {
        for (const a of args) if (!/^[-+]/.test(pal(a))) ctx.readonlyVars.add(pal(a).split(/\+?=/)[0]);
      }
      // la asignación pisa el valor entero sólo si es el comando entero, en el shell de arriba y sin redirecciones (una que
      // falla, en zsh, no asigna); no detrás de `|` ni de `&` (subshell), ni sobre un arreglo (bash pisa el primero)
      const pisaSeguro = prof === 0 && !pp.words.length && !pp.redirections.length && !/^(\||&)/.test(segs[k].sep || '');
      const eraArreglo = new Set(pp.assignments.filter((a) => Object.prototype.hasOwnProperty.call(ctx.arrays || {}, a.name)).map((a) => a.name));
      // las asignaciones, DESPUÉS de las palabras: `X=a cmd $X` usa la X de antes. Detrás de `;` (o al principio) y fuera
      // de ramas, una reasignación REEMPLAZA el valor, como el shell; detrás de `&&`, `|`… la unión (#28, contrato del carril G)
      sp.applyAssignments(ctx, pp, { previousSep: k ? segs[k - 1].sep : '' });
      // un `for` con todas sus palabras leídas: su variable vale esas palabras (lo dejó juzgado judgeProgram)
      if (ctx.forLeido) { ctx.vars[ctx.forLeido.nombre] = ctx.forLeido.valores; ctx.forLeido = null; }
      // `read` y `mapfile` le dan a sus variables lo que les llega por la entrada: la variable sale de esos comandos como
      // de una sustitución, y se juzga donde se usa (`git ls-files .tycon | while read f; do rm "$f"; done`, T-1302)
      // La entrada es la de su tubería, o la de la última tubería que entra a un grupo o un lazo (`… | { echo; read f; }`,
      // `… | while true; do read f; …`): el partidor no deja ver dónde cierra el grupo, y esa entrada sigue viva hasta la
      // próxima tubería, por el lado seguro. Las fuentes se suman a las que la variable ya tiene: el `read` puede no correr,
      // o correr en otro shell (detrás de una tubería, en un grupo, en una función), y el partidor no deja ver cuál
      if (LEEN_LA_ENTRADA.has(prog)) {
        // un nombre armado por una variable de valor conocido (`read "$n"`, `read ${n:-y}`) es ese nombre (T-1385)
        const nombreLeido = (raw) => {
          if (!/\$/.test(String(raw))) return pal(raw);
          const e = expandir(raw);
          const lits = e && !e.unknown && e.patterns.length === 1 && sp.patternIsLiteral(e.patterns[0]) ? sp.patternToLiteral(e.patterns[0]) : null;
          return lits !== null ? lits : pal(raw);
        };
        // y el nombre de respaldo de `${n:-y}` aunque `n` no se sepa
        const respaldo = (raw) => { const m = /^"?\$\{[A-Za-z_]\w*:?[-=]([A-Za-z_]\w*)\}"?$/.exec(String(raw)); return m ? m[1] : pal(raw); };
        const nombres = [...new Set([...variablesDeLectura(prog, args.map(pal)), ...variablesDeLectura(prog, args.map(nombreLeido)),
          ...variablesDeLectura(prog, args.map(respaldo))])];
        // los heredocs de su segmento (con los de sus sustituciones) y los que todavía no se leyeron (el del `done` que
        // cierra su lazo), campo por campo
        const heredocs = doc.lista.slice(sigAntes).flatMap((h, x) => ecosDeHeredoc(h, sigAntes + x));
        const fuentes = [...new Set([...tuberiaTextos, ...entradaViva, ...porExec, ...conCampos(entradasDeLectura(pp, segs, parsed, k)), ...heredocs])];
        for (const n of nombres) {
          if (fuentes.length) ctx.substitutionsOf[n] = juntarFuentes([...new Set([...(ctx.substitutionsOf[n] || []), ...fuentes])], 64);
        }
      }
      // `printf -v g …` guarda en `g` lo que imprimiría: sale de ese `printf` como de una sustitución, y se juzga donde se usa
      // (`printf -v g %s "$f"; rm "$g"`, T-1385)
      if (prog === 'printf' && args.length > 1 && pal(args[0]) === '-v' && /^[A-Za-z_]\w*/.test(pal(args[1]))) {
        const n = /^[A-Za-z_]\w*/.exec(pal(args[1]))[0];
        const resto = args.slice(2);
        // las variables que usa traen sus fuentes; lo que imprime se lee sólo si ninguna sale de una sustitución (si no,
        // un `printf -v v … "$v"` repetido crece en cada sentencia y vence el reloj del freno)
        const usadas = variablesUsedIn(resto.join(' '));
        const deSustitucion = usadas.flatMap((x) => ctx.substitutionsOf[x] || []);
        // El texto del printf va siempre, también lo que imprime (T-1423: `v=$(…); printf -v v "%s/%s" "$v" <ruta>`). Donde
        // usa la misma variable va sin ella (sus fuentes ya están en la unión): así leerlo no la expande en cadena
        const sinSiMisma = (raw) => String(raw).replace(new RegExp(`\\$(?:\\{[#!]?${n}(?![\\w])[^}]*\\}|${n}(?![\\w]))`, 'g'), '');
        const restoSin = resto.map(sinSiMisma);
        const ecosImpresos = (printedText('printf', restoSin) || []).map((t) => `echo ${citarParaShell(t)}`);
        const fuentes = [`printf ${restoSin.join(' ')}`, ...deSustitucion, ...conCampos(ecosImpresos)];
        // se suman a las que ya tenía, con el mismo tope que las de `read`: ninguna se descarta
        ctx.substitutionsOf[n] = juntarFuentes([...new Set([...(ctx.substitutionsOf[n] || []), ...fuentes])], 64);
      }
      // lo que el shell pisó seguro olvida también de qué sustitución salía (`F=$(…); F=/tmp/a; rm $F`); si no, la unión
      pp.assignments.forEach((a, j) => {
        const olvida = pisaSeguro && ctx.replaced.has(a.name) && a.op !== '+=' && !a.element && !a.array
          && !eraArreglo.has(a.name) && !ctx.readonlyVars.has(a.name);
        const subs = olvida ? subsDe[j] : [...(ctx.substitutionsOf[a.name] || []), ...subsDe[j]];
        if (subs.length) ctx.substitutionsOf[a.name] = juntarFuentes([...new Set(subs)], 16);
        else if (olvida) delete ctx.substitutionsOf[a.name];
      });
      // `declare -n r=f` (también `typeset`, `local`): `r` es otro nombre de `f`, y vale lo que vale `f` (T-1385)
      if ((prog === 'declare' || prog === 'typeset' || prog === 'local') && args.some((a) => /^-[A-Za-z]*n/.test(pal(a)))) {
        const pares = [...pp.assignments.map((a) => `${a.name}=${pal(a.raw)}`), ...args.map(pal)];
        for (const a of pares) {
          const m = /^([A-Za-z_]\w*)=([A-Za-z_]\w*)$/.exec(a);
          if (!m) continue;
          // se SUMA a lo que ya valía: la declaración puede no correr en este shell (`false && …`, una función, un
          // subshell, `local`), y entonces el nombre sigue valiendo lo de antes
          if (ctx.vars[m[2]] !== undefined) ctx.vars[m[1]] = [...new Set([...[].concat(ctx.vars[m[1]] === undefined ? [] : ctx.vars[m[1]]), ...[].concat(ctx.vars[m[2]])])];
          const subs = ctx.substitutionsOf[m[2]] || [];
          ctx.substitutionsOf[m[1]] = juntarFuentes([...new Set([...(ctx.substitutionsOf[m[1]] || []), ...subs, `echo "\${${m[2]}}"`])], 64);
        }
      }
      // un `done`, `fi` o `esac` que entra a una tubería le da lo que imprime todo su lazo, su `if` o su `case`
      // (`for x in …; do echo $x; done | xargs rm`, T-1385): los segmentos desde el que lo abre
      const delCompuesto = [];
      const w0k = pp.words.length ? pal(pp.words[0]) : '';
      if (segs[k].sep === '|' && (w0k === 'done' || w0k === 'fi' || w0k === 'esac')) {
        let nivel = 0; let abrio = false;
        for (let j = k - 1; j >= 0 && delCompuesto.length < 64; j--) {
          const pj = parsed[j]; const wj = pj.words.length ? pal(pj.words[0]) : '';
          if (wj === 'done' || wj === 'fi' || wj === 'esac') nivel++;
          const abre = pj.reserved.some((r) => r === 'while' || r === 'until' || r === 'if') || wj === 'for' || wj === 'select' || wj === 'case';
          delCompuesto.unshift(j);
          if (abre) { if (nivel === 0) { abrio = true; break; } nivel--; }
        }
        // más de 64 comandos sin llegar al que lo abre: lo de antes, como un texto sin leer (T-1413)
        if (!abrio && delCompuesto.length >= 64 && delCompuesto[0] > 0) {
          const v = unreadTextVerdict(segs.slice(0, delCompuesto[0]).map((x) => x.texto).join('\n'), cwd, 'un lazo, un if o un case de más de 64 comandos que entra a una tubería');
          if (v) return { veredicto: v };
        }
      }
      tuberia = segs[k].sep === '|'
        ? [...tuberia, pipeEntry(pp, cwd), ...delCompuesto.map((j) => pipeEntry(parsed[j], cwd)), ...deDescriptor,
          // lo que imprime una función que se llama acá (`f | xargs rm`, T-1412), y las funciones que ésa llama
          // (también desde una sustitución del comando, `echo $(g) | xargs rm`, o dentro del lazo, el if o el case que entra)
          ...[...(definicion ? [] : [k]), ...delCompuesto].flatMap((x) => cuerposQueLlama(segs[x].texto)).flatMap((c) => pipeEntriesOf(c, cwd, false))] : [];
      // lo que entra a la tubería: el comando, sus heredocs y, de un echo o un printf, cada campo de lo que imprime
      tuberiaTextos = segs[k].sep === '|'
        ? [...tuberiaTextos, ...conCampos([segs[k].texto, ...delCompuesto.map((j) => segs[j].texto)]), ...cuerposAca.flatMap((t) => ecos(t)),
          ...(deDescriptor.length ? porExec : [])]
        : [];
      if (segs[k].sep === '|') entradaViva = tuberiaTextos;
      // `exec 3< <(…)`, `exec 3<<< …` o un heredoc de `exec` dejan abierta esa entrada para lo que sigue: un `read` la puede
      // leer (`read f <&3`)
      if (pp.words.length && pal(pp.words[0]) === 'exec') {
        for (const red of pp.redirections) {
          if (red.target === null || red.dup) continue;
          if (red.op === '<<<') porExec.push(`echo ${red.target}`, ...ecos(pal(red.target)));
          else if (red.op === '<') { const t = processSubstitutionText(red.target); if (t !== null) porExec.push(...conCampos([t])); }
        }
        porExec.push(...cuerposAca.flatMap((t) => ecos(t)));
        porExec = [...new Set(porExec)];
      }
      // `coproc …` deja la salida de su comando abierta para un `read -u`, un `mapfile -u` o un `<&N` (T-1385): su texto,
      // y el del grupo que le sigue si sólo trae el nombre (`coproc C { …; }`)
      if (pp.words.length && pal(pp.words[0]) === 'coproc') {
        const propios = [segs[k].texto.replace(/^\s*coproc\b/, '')];
        if (pp.words.length <= 2) for (let j = k + 1; j < segs.length && j <= k + 8; j++) { propios.push(segs[j].texto); if (/\}\s*$/.test(segs[j].texto) || segs[j].sep !== ';') break; }
        porExec = [...new Set([...porExec, ...conCampos(propios)])];
      }
    }
    // un heredoc de shell cuya marca no apareció (una forma rara del partidor): se juzga igual, con la carpeta del final
    if (propio) {
      for (; doc.sig < doc.lista.length; doc.sig++) {
        const h = doc.lista[doc.sig];
        if (!h.shell) continue;
        const v = prof < MAX_NESTING ? texto(h.cuerpo, cwd, prof + 1).veredicto : unreadTextVerdict(h.cuerpo, cwd, NESTING_REASON);
        if (v) return { veredicto: v };
      }
    }
    // las trampas que puso este texto corren al terminarlo, con las variables y las funciones de entonces (T-1412)
    // (las de más de 16 en el comando, como un texto sin leer con los valores de entonces)
    for (const [i, tr] of ctx.trampas.slice(trampasAntes).entries()) {
      const v = trampasAntes + i >= 16 ? unreadTextVerdict(tr.t, tr.cwd, 'más de 16 trampas en un comando')
        : prof < MAX_NESTING ? texto(tr.t, tr.cwd, prof + 1).veredicto : unreadTextVerdict(tr.t, tr.cwd, NESTING_REASON);
      if (v) return { veredicto: v };
    }
    return { veredicto: null, cwd };
  };

  const cwd0 = escPatron(conBarras(path.resolve(String((payload && payload.cwd) || process.cwd()))));
  const r0 = texto(cmd, cwd0, 0);
  if (r0.veredicto) return r0.veredicto;
  // La variable PARALLEL le da opciones a `parallel` desde cualquier lugar del comando (delante, detrás de `sudo`, `nice`
  // o `nohup`, entre comillas, en un shell de afuera): si el comando nombra las dos cosas, el freno no sabe qué reemplazos
  // trae, y el comando entero es un texto sin leer.
  const sinAdornos = cmd.replace(/\\\r?\n/g, '').replace(/['"\\]/g, '');
  if (/(?<![\w$])PARALLEL(?!\w)/.test(sinAdornos) && new RegExp(`(?<![\\w.-])(?:${NOMBRES_DE_PARALLEL})(?![\\w-])`).test(sinAdornos)) {
    const vP = unreadTextVerdict(cmd, cwd0, 'las opciones de parallel que llegan por su variable'); if (vP) return vP;
  }
  return programaPorHeredoc(cmd, sp) || null;
}

/**
 * El programa de un intérprete (python, node…) que llega por su entrada —un heredoc o un here-string— se juzga como el
 * de `python3 -c`: si nombra el catálogo, el índice o la memoria, frena. Cuenta el intérprete del comando que recibe el
 * texto y el de las etapas que le siguen en la tubería (`cat <<EOF | python3`); lo que va a un archivo
 * (`cat > x.py <<EOF`) o a un programa que vive en un archivo (`node tool.js <<EOF`) es dato. Un `bash -c "…"` se mira
 * por dentro.
 */
function programaPorHeredoc(cmd, sp, prof = 0) {
  if (!cmd.includes('<<')) return null;
  for (const p of sp.programasPorEntrada(cmd)) {
    const m = MENCION_PROTEGIDA.exec(String(p.cuerpo || ''));
    if (m && !soloEnOraciones(p)) return { motivo: `ese comando ESCRIBE sobre ${m[0]} (lo nombra el programa que el intérprete recibe por su entrada).` };
  }
  // El heredoc que le llega a un xargs con un intérprete lo juzga juzgarXargs, que sabe si le llega en el lugar del
  // programa. Salvo con el renglón del heredoc continuado con una barra (`cat <<EOF | \\` y el xargs abajo): para el shell
  // el cuerpo empieza después del renglón lógico, shell-parse cuenta los renglones continuados como cuerpo, y ese xargs no
  // se juzga. Esos renglones se miran acá: un xargs o un parallel con un intérprete en ellos juzga el heredoc como su programa.
  const continuados = sp.heredocs(cmd).filter((h) => /\\\s*$/.test(String(h.resto || ''))).map((h) => {
    const renglones = String(h.cuerpo || '').split('\n');
    const k = renglones.findIndex((r) => !/\\\s*$/.test(r));
    return renglones.slice(0, k < 0 ? renglones.length : k + 1).join('\n');
  });
  const x = continuados.length ? XARGS_CON_INTERPRETE.exec(continuados.join('\n')) : null;
  if (x) {
    for (const h of sp.heredocs(cmd)) {
      const m = MENCION_PROTEGIDA.exec(String(h.cuerpo || ''));
      if (m) return { motivo: `ese comando ESCRIBE sobre ${m[0]} (lo nombra un heredoc que puede llegarle a «${x[1]}» como programa de un intérprete).` };
    }
  }
  if (prof >= 6) return null;                                               // el mismo tope de anidamiento de `texto`
  for (const interno of sp.tokens(cmd).filter((t, i, ts) => i > 0 && ts[i - 1] === '-c' && t.includes('<<'))) {
    const v = programaPorHeredoc(interno, sp, prof + 1);
    if (v) return v;
  }
  return null;
}

/**
 * ¿Cada mención protegida del programa de node o python que llega por la entrada está en una ORACIÓN? (T-1165) Una
 * oración es el texto de una comilla o de un comentario que, en el mismo renglón, tiene al menos dos palabras de letras
 * además de la mención: «El catálogo .tycon/production.json se edita con el editor». Eso no es una ruta que el programa
 * pueda abrir: una ruta sola, una lista de rutas o un renglón con sólo la ruta siguen frenando. Tampoco pasa: el texto
 * que el shell expande (delimitador sin comillas con `$` o una comilla invertida), una comilla seguida de un método o un
 * índice (`'…'.split(' ')`), una plantilla con `${…}`, una cadena de formato de python, y un programa que corre otro
 * programa o evalúa texto (child_process, exec, system, subprocess, eval…). Lo armado a propósito para que una oración
 * se vuelva ruta (cortarla con un índice guardado en otra variable) es un límite conocido.
 */
// sin `\b` delante de los verbos: `os.posix_spawn`, `os.execvp` y `_exec` los llevan pegados a otra palabra. También el
// `$\`…\`` de zx y el `.run(` de invoke o fabric
const CORRE_OTRO_PROGRAMA = /child_process|exec|spawn|\bsystem\b|popen|subprocess|\beval\b|\bFunction\s*\(|\bvm\.|__import__|\bimport\s*\(|\bshell\s*=|\bcompile\s*\(|\brunpy\b|\bpty\b|\bWorker\s*\(|\$`|\.run\s*\(/i;
const PALABRA_DE_LETRAS = /^[«"'`(¿¡]*[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,}[»"'`).,;:!?]*$/;
function menciones(texto) {
  const out = [];
  const re = new RegExp(MENCION_PROTEGIDA.source, 'gi');
  let m;
  while ((m = re.exec(texto))) out.push({ k: m.index, n: m[0].length });
  return out;
}
/** Los tramos de texto (comillas y comentarios) del programa, con dónde empieza y termina el contenido. */
function tramosDeTexto(src, py) {
  const out = [];
  let i = 0;
  // Una `/` que el lector no sabe si es una división o una expresión regular es DUDOSA: leerla mal corre las comillas que
  // siguen, y lo que es código puede quedar leído como el texto de una oración. Desde la primera dudosa, ninguna mención
  // cuenta como oración (`soloEnOraciones`): el lado seguro
  let dudaDesde = Infinity;
  const dudar = (k) => { if (k < dudaDesde) dudaDesde = k; };
  // las palabras detrás de las que va una expresión: una `/` abre una expresión regular
  const PIDE_EXPRESION = /(?:^|[^\w$.])(?:return|typeof|case|do|else|in|of|void|yield|await|throw|instanceof|delete|new|extends)$/;
  // el último carácter de código antes de `k`: salta los blancos y los comentarios ya leídos; con `renglon`, sólo los
  // blancos del mismo renglón (`if (x) /* … */ /'/`)
  const antesDe = (k, renglon) => {
    let q = k - 1; let t = out.length - 1;
    for (;;) {
      while (q >= 0 && (renglon ? /[ \t]/ : /\s/).test(src[q])) q--;
      while (t >= 0 && out[t].de > q) t--;
      if (t >= 0 && out[t].tipo === 'comentario' && out[t].de <= q && q < out[t].a) { q = out[t].de - 1; continue; }
      return q;
    }
  };
  // ¿el `)` de `j` cierra la condición de un `if`, `while`, `for` o `with`? Ahí termina la cabeza de una sentencia, no un
  // operando: una `/` detrás abre una expresión regular (`if (x) /'/; …`, T-1406). Su `(` se busca hacia atrás, saltando
  // las comillas, los comentarios y las expresiones regulares ya leídos, hasta 4000 caracteres. Sin encontrarla, o con un
  // comentario que el lector no corta en el camino (`<!--`, `-->`, `#!` del primer renglón), no se sabe: null
  // los comentarios de JavaScript con forma de HTML (`<!--` y `-->`, que cortan el renglón); con `includes`, no con una
  // expresión regular: no es un filtro de HTML
  const comentarioHtml = (t) => t.includes('<!--') || t.includes('-->');
  const cierraCabeza = (j) => {
    let nivel = 0; let t = out.length - 1;
    for (let p = j; p >= 0 && j - p < 4000; p--) {
      while (t >= 0 && out[t].de > p) t--;
      if (t >= 0 && p < out[t].a) { p = out[t].de; continue; }
      if (src[p] === ')') nivel += 1;
      else if (src[p] === '(' && (nivel -= 1) === 0) {
        const desde = src.lastIndexOf('\n', p) + 1;
        if (comentarioHtml(src.slice(desde, j)) || (desde === 0 && src.startsWith('#!'))) return null;
        // la palabra delante del `(`, aunque haya comentarios o blancos en el medio (`if /* … */ (x)`)
        const q = antesDe(p);
        return /(?:^|[^\w$.])(?:if|while|with|for(?:\s+await)?)$/.test(src.slice(Math.max(0, q - 16), q + 1));
      }
    }
    return null;
  };
  // la `/` de `k` detrás de un `)`: una expresión regular tras la cabeza de un `if`…, una división tras un operando y, sin
  // saberlo, dudosa (leída como expresión regular)
  const trasParentesis = (j, k) => { const c = cierraCabeza(j); if (c === null) dudar(k); return c !== false; };
  // ¿el `/` de `k` abre una expresión regular de JavaScript? Sí detrás de un operador, una apertura o el principio
  const abreRegex = (k) => {
    const j = antesDe(k, true);
    // detrás de `i++` o `i--` es una división, no una expresión regular
    if (j > 0 && /[+-]/.test(src[j]) && src[j - 1] === src[j]) return false;
    // detrás del `)` de la condición de un `if`, `while`, `for` o `with`, una expresión regular (T-1406)
    if (j >= 0 && src[j] === ')') return trasParentesis(j, k);
    // detrás de una `}`: el fin de un bloque (expresión regular) o de un objeto (división); el lector no lo sabe
    if (j >= 0 && src[j] === '}') { dudar(k); return true; }
    // detrás de una división, otra barra abre una expresión regular (`4 / /'/.lastIndex`); detrás del cierre de una
    // expresión regular ya leída, es una división, también con comentarios en el medio (`/a/ /**/ / 2`)
    if (j >= 0 && src[j] === '/') {
      let t = out.length - 1;
      while (t >= 0 && out[t].tipo === 'comentario' && out[t].de > j) t--;
      return !(t >= 0 && out[t].tipo === 'regex' && out[t].a === j + 1);
    }
    // …también en el renglón siguiente, porque JavaScript no corta la oración ahí (T-1308), pero sólo si el renglón de
    // arriba es código simple que termina en un operando y el `++`: no la cola de un comentario que el lector no corta
    // (`#!/usr/bin/env node --`, `<!-- … --`, `--> … --`) ni de una comilla o un comentario ya leídos
    if (j >= 0 && src[j] === '\n') {
      let p = j;
      while (p >= 0 && /\s/.test(src[p])) p--;
      const ini = src.lastIndexOf('\n', p) + 1;
      const renglon = src.slice(ini, p + 1);
      const ultimo = out[out.length - 1];
      const limpio = !(ultimo && ultimo.fin >= ini);
      if (/^[\w$.()[\] \t=,;]*[\w$)\]][ \t]*(?:\+\+|--)$/.test(renglon) && limpio) return false;
      // …y detrás de un `)` o un `]` que cierra un operando, con la misma regla que en el mismo renglón (T-1406): no el `)`
      // de la condición de un `if`, un `while`, un `for` o un `with`
      if (/^[\w$.()[\] \t=,;]*[)\]]$/.test(renglon) && limpio) return src[p] === ')' ? trasParentesis(p, k) : false;
      // con otro renglón arriba, una expresión regular sólo si su último código es un operador, una apertura o una palabra
      // que pide una expresión: si termina en un operando, JavaScript sigue la oración y la `/` es una división. Un
      // comentario al final del renglón se salta; uno que el lector no corta (`<!--`, `-->`, `#!`) no se sabe: dudosa
      const q = antesDe(k);
      const desde = src.lastIndexOf('\n', q) + 1;
      const opaco = comentarioHtml(src.slice(desde, q + 1)) || (desde === 0 && src.startsWith('#!'));
      const pideExpresion = q < 0 || (/[(,=:[!&|?{;+\-*%<>~^]/.test(src[q]) && !(q > 0 && /[+-]/.test(src[q]) && src[q - 1] === src[q]))
        || PIDE_EXPRESION.test(src.slice(Math.max(0, q - 16), q + 1));
      if (opaco || !pideExpresion) dudar(k);
      return true;
    }
    if (j < 0 || /[(,=:[!&|?{};+\-*%<>~^\n]/.test(src[j])) return true;
    return PIDE_EXPRESION.test(src.slice(Math.max(0, j - 16), j + 1));
  };
  while (i < src.length) {
    const c = src[i];
    if (py && c === '#') { const f = src.indexOf('\n', i); const fin = f < 0 ? src.length : f; out.push({ ini: i + 1, fin, tipo: 'comentario', de: i, a: fin }); i = fin; continue; }
    if (!py && c === '/' && src[i + 1] === '/') { const f = src.indexOf('\n', i); const fin = f < 0 ? src.length : f; out.push({ ini: i + 2, fin, tipo: 'comentario', de: i, a: fin }); i = fin; continue; }
    if (!py && c === '/' && src[i + 1] === '*') { const f = src.indexOf('*/', i + 2); if (f < 0) return null; out.push({ ini: i + 2, fin: f, tipo: 'comentario', de: i, a: f + 2 }); i = f + 2; continue; }
    if (!py && c === '/' && abreRegex(i)) {
      // la expresión regular: hasta la `/` sin escapar fuera de una clase, en el mismo renglón
      let j = i + 1; let clase = false;
      for (; j < src.length && src[j] !== '\n'; j++) {
        if (src[j] === '\\') { j++; continue; }
        if (src[j] === '[') clase = true; else if (src[j] === ']') clase = false; else if (src[j] === '/' && !clase) break;
      }
      if (src[j] !== '/') return null;                     // no se sabe leer: el llamador frena
      out.push({ ini: i + 1, fin: j, tipo: 'regex', de: i, a: j + 1 });
      i = j + 1;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      // en python, un prefijo pegado (f, r, b, u, rb…) cambia la comilla: f y una cadena de formato evalúan lo de las llaves
      const prefijo = py ? (/([A-Za-z]{1,2})$/.exec(src.slice(Math.max(0, i - 2), i)) || [])[1] || '' : '';
      const triple = py && src.startsWith(c.repeat(3), i);
      const cierre = triple ? c.repeat(3) : c;
      let j = i + cierre.length;
      const crudo = /r/i.test(prefijo);
      for (; j < src.length; j++) {
        if (src[j] === '\\' && !crudo) { j++; continue; }
        if (src.startsWith(cierre, j)) break;
        if (!triple && c !== '`' && src[j] === '\n') return null;    // una comilla sin cerrar en su renglón
      }
      if (j >= src.length) return null;
      const t = { ini: i + cierre.length, fin: j, tipo: 'comilla', formato: /f/i.test(prefijo) || (c === '`' && src.slice(i, j).includes('${')),
        despues: src.slice(j + cierre.length).match(/^\s*(\S?)/)[1], de: i, a: j + cierre.length };
      out.push(t);
      i = j + cierre.length;
      continue;
    }
    i++;
  }
  out.dudaDesde = dudaDesde;
  return out;
}
function soloEnOraciones(programa) {
  const cuerpo = String(programa.cuerpo || '');
  const ms = menciones(cuerpo);
  if (!ms.length) return true;
  if (!/^(?:node|nodejs|python[\d.]*)$/.test(String(programa.interprete || ''))) return false;
  if (!programa.comillas && /[$`]/.test(cuerpo)) return false;
  if (CORRE_OTRO_PROGRAMA.test(cuerpo)) return false;
  const tramos = tramosDeTexto(cuerpo, /^python/.test(programa.interprete));
  if (!tramos) return false;
  return ms.every(({ k, n }) => {
    // después de una `/` que el lector no supo leer, las comillas pueden estar corridas (`tramosDeTexto`)
    if (k + n > tramos.dudaDesde) return false;
    const t = tramos.find((x) => x.ini <= k && k + n <= x.fin);
    if (!t || t.tipo === 'regex' || t.formato || t.despues === '.' || t.despues === '[') return false;
    // suelta entre las palabras: pegada a una barra o a otra letra es la cola de una ruta (`/Disco de Ana/.tycon/…`)
    if (k > t.ini && !/[\s«("'`¿¡]/.test(cuerpo[k - 1])) return false;
    if (k + n < t.fin && !/[\s.,;:!?)»"'`]/.test(cuerpo[k + n])) return false;
    const ini = Math.max(t.ini, cuerpo.lastIndexOf('\n', k) + 1);
    const finRenglon = cuerpo.indexOf('\n', k + n);
    const fin = Math.min(t.fin, finRenglon < 0 ? cuerpo.length : finRenglon);
    const renglon = cuerpo.slice(ini, k) + ' ' + cuerpo.slice(k + n, fin);
    return renglon.split(/\s+/).filter((w) => PALABRA_DE_LETRAS.test(w)).length >= 2;
  });
}

/** El patrón de `find -name` como RegExp (find no expande llaves: `production-{index,memory}.json` es literal, X10). */
function globDeFind(g, ci) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '\\' && i + 1 < g.length) { re += g[++i].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); continue; }
    if (c === '*') { re += '.*'; continue; }
    if (c === '?') { re += '.'; continue; }
    if (c === '[') {
      const k = g.indexOf(']', i + 2);
      if (k > 0) { let cl = g.slice(i + 1, k); if (/^[!^]/.test(cl)) cl = `^${cl.slice(1)}`; re += `[${cl.replace(/\\/g, '\\\\')}]`; i = k; continue; }
    }
    re += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  // Un patrón que no se puede leer coincide con todo: el freno frena (por el lado seguro).
  try { return new RegExp(`^${re}$`, ci ? 'i' : ''); } catch { return { test: () => true }; }
}

/**
 * ¿La sustitución es una lista de archivos de git (`git diff --name-only … -- .tycon`, `git ls-files src .tycon`), con a
 * lo sumo filtros de texto detrás? Su salida son nombres, y un guion que la recibe entera los recibe como dato (T-1197).
 * No cuenta si nombra un archivo protegido (`production…`), si lleva comodines, llaves, sustituciones o redirecciones,
 * o si algún tramo es otra cosa.
 */
function listaDeGit(t) {
  const texto = String(t);
  // un salto de renglón separa comandos: lo que viene después no es parte de la lista
  if (/produc|[*?[\]{}<>`;&\n\r]|\$\(|\|\|/i.test(texto)) return false;
  const tramos = texto.split('|').map((x) => x.trim().split(/\s+/));
  const [git, sub, ...resto] = tramos[0];
  if (git !== 'git') return false;
  const nombres = sub === 'ls-files' || (['diff', 'log', 'show'].includes(sub) && resto.includes('--name-only'));
  if (!nombres || resto.some((w) => /^--?(?:output|ext-diff|textconv|exec|upload-pack)/.test(w.replace(/['"]/g, '')))) return false;
  return tramos.slice(1).every((w) => ['tr', 'sort', 'paste', 'cut', 'head', 'tail', 'grep'].includes(w[0])
    && !w.slice(1).some((x) => /^-[A-Za-z]*o$|^--output/.test(x)));
}

/** Los nombres de las variables que una palabra cruda usa (`$F`, `${F}`, `${F:-…}`). Por el lado seguro: no mira comillas. */
/**
 * Un texto que le llega a un `read` (un heredoc, un `<<<`), como un `echo` con cada campo que `read` puede separar: el
 * separador lo elige IFS, que puede ser cualquier carácter (`IFS=@`, `IFS=x`). Los campos salen de partir en todo lo que
 * no va en un nombre de archivo y, cada pedazo, en cada uno de sus caracteres. Un solo `echo` con todas las palabras: un
 * tope de campos lo esquivaría quien ponga muchos campos antes del nombre.
 */
const MENCION_SIN_BORDES = new RegExp(MENCION_PROTEGIDA.source.replace(/^\(\?<!\[[^\]]*\]\)/, '').replace(/\(\?!\[[^\]]*\]\)$/, ''), 'gi');
function ecosDeCampos(texto) {
  const campos = new Set();
  // un nombre protegido escrito en cualquier lugar del texto, aun pegado a otras letras, es un campo: lo corte el IFS que
  // lo corte (`IFS=qz` con `xq.tycon/production.jsonz`)
  for (const m of String(texto).matchAll(MENCION_SIN_BORDES)) campos.add(m[0]);
  for (const pedazo of String(texto).split(/[^\w./-]+/)) {
    if (!pedazo || campos.has(pedazo)) continue;
    campos.add(pedazo);
    for (const c of new Set(pedazo)) for (const x of pedazo.split(c)) if (x) campos.add(x);
  }
  return campos.size ? [`echo ${[...campos].map(citarParaShell).join(' ')}`] : [];
}

/**
 * Las fuentes de una variable, con un tope de textos: las que pasan del tope no se pierden, van juntas en el último, un
 * texto de shell con una por renglón. Un tope que descarta lo esquiva quien lee muchas veces antes de leer el nombre.
 */
function juntarFuentes(lista, tope) {
  return lista.length <= tope ? lista : [...lista.slice(0, tope - 1), lista.slice(tope - 1).join('\n')];
}

// Los comandos que guardan en variables lo que les llega por la entrada.
const LEEN_LA_ENTRADA = new Set(['read', 'mapfile', 'readarray']);
/**
 * Las variables que llena un `read` (las palabras que no son opciones, y el arreglo de `-a`/`-A`) o un `mapfile` (la
 * primera que no es opción, o MAPFILE). Las opciones con su valor aparte se saltean, como en shell-parse.
 */
function variablesDeLectura(prog, args) {
  // `read a[0]` guarda en el arreglo `a`: cuenta su nombre, sin el índice
  const base = (w) => { const m = /^([A-Za-z_]\w*)(?:\[[^\]]*\])?$/.exec(w || ''); return m ? m[1] : null; };
  const nombre = (w) => base(w) !== null;
  const out = [];
  let sinOpciones = false;                                   // después de `--` todo es un nombre
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    if (w === '--' && !sinOpciones) { sinOpciones = true; continue; }
    // las opciones como las lee getopt: la primera letra que lleva valor se come el resto de la palabra o, si es la
    // última, la palabra siguiente (`-ra f`, `-ar f`, `-aarr`); el valor de `-a` es el arreglo que se llena
    if (!sinOpciones && /^-./.test(w)) {
      const conValor = prog === 'read' ? 'adinNptu' : 'dnOsuCc';
      for (let x = 1; x < w.length; x++) {
        if (!conValor.includes(w[x])) continue;
        const valor = x < w.length - 1 ? w.slice(x + 1) : args[++k];
        if (prog === 'read' && w[x] === 'a' && nombre(valor)) out.push(base(valor));
        break;
      }
      continue;
    }
    if (nombre(w)) out.push(base(w));
    if (prog !== 'read') break;
  }
  if (prog !== 'read' && !out.length) out.push('MAPFILE');
  if (prog === 'read' && !out.length) out.push('REPLY');
  return out;
}

function variablesUsedIn(raw) {
  const out = new Set(); const re = /\$\{?([A-Za-z_]\w*)/g; let m;
  while ((m = re.exec(String(raw)))) out.add(m[1]);
  return [...out];
}

/**
 * La palabra con cada `${X:-texto}` (también `-`, `:=`, `=`, `:+`, `+`) cambiado por su `texto`: el valor por defecto es
 * uno de los valores posibles de la palabra, y el expansor sólo ve «desconocido» (pase adversarial de la 8.14 A, #3).
 * `${X:?…}` no entra: si X falta, el shell corta con un error. A lo sumo 8 lecturas.
 */
function parameterDefaultReadings(raw) {
  const s = String(raw); const out = [];
  let simples = false; let dobles = false;
  for (let i = 0; i < s.length && out.length < 8; i++) {
    const c = s[i];
    if (simples) { if (c === "'") simples = false; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" && !dobles) { simples = true; continue; }
    if (c === '"') { dobles = !dobles; continue; }
    if (c !== '$' || s[i + 1] !== '{') continue;
    let prof = 0; let j = i + 1;
    for (; j < s.length; j++) {
      if (s[j] === '\\') { j++; continue; }
      if (s[j] === '{') prof++;
      else if (s[j] === '}' && --prof === 0) break;
    }
    if (j >= s.length) break;
    const m = /^(?:[A-Za-z_]\w*|\d+|[@*#?$!-])(:?[-=+])([\s\S]*)$/.exec(s.slice(i + 2, j));
    if (m) {
      const alt = s.slice(0, i) + m[2] + s.slice(j + 1);
      out.push(alt);
      for (const a2 of parameterDefaultReadings(alt)) if (out.length < 8) out.push(a2);
    }
  }
  return [...new Set(out)];
}

/**
 * Un texto con los escapes ya leídos, como los lee `echo -e`, el `echo` de zsh, `print` y `printf %b` (T-1409): `\xHH`,
 * `\uHHHH`, `\UHHHHHHHH`, `\n`, `\t`… y el octal, con sus dos lecturas: la de echo (`\0` y hasta tres cifras) y la del
 * formato de printf (hasta tres cifras, sin el `0` delante). `{ echo, printf }`.
 */
function escapesLeidos(s) {
  const ESC = { n: '\n', t: '\t', r: '\r', '\\': '\\', a: '', b: '', f: '', v: '', e: '', E: '' };
  const leer = (re, octal) => String(s).replace(re, (todo, x, u, o, c) => {
    if (x) return String.fromCharCode(parseInt(x, 16));
    if (u) { const n = parseInt(u.slice(1), 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
    if (o !== undefined) return String.fromCharCode(parseInt(octal(o) || '0', 8) & 255);
    return c in ESC ? ESC[c] : todo;
  });
  return {
    echo: leer(/\\(?:x([0-9A-Fa-f]{1,2})|(u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8})|0([0-7]{0,3})|([\s\S]))/g, (o) => o),
    printf: leer(/\\(?:x([0-9A-Fa-f]{1,2})|(u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8})|([0-7]{1,3})|([\s\S]))/g, (o) => o),
  };
}

/**
 * Lo que imprime `printf <formato> <args…>`: `%s` y compañía toman el argumento siguiente, y el formato se repite. `%b`
 * lee los escapes de su argumento con la lectura `b` del octal ('echo' o 'printf', ver `escapesLeidos`).
 */
function printfOutput(fmt, args, b = 'echo') {
  const { largoDeEspecificadorPrintf } = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const ESC = { n: '\n', t: '\t', r: '\r', '\\': '\\', a: '', b: '', f: '', v: '', e: '' };
  let out = ''; let k = 0; let usados;
  do {
    usados = false;
    for (let i = 0; i < fmt.length; i++) {
      const c = fmt[i];
      // `\xHH` y `\NNN` (octal, también `\0`) son un carácter (T-1385: `printf '\x2etycon/…'`)
      const hex = c === '\\' ? /^x([0-9A-Fa-f]{1,2})/.exec(fmt.slice(i + 1, i + 4)) : null;
      if (hex) { out += String.fromCharCode(parseInt(hex[1], 16)); i += hex[0].length; continue; }
      // `\uHHHH` y `\UHHHHHHHH`: bash los lee también en el formato
      const uni = c === '\\' ? /^(?:u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8}))/.exec(fmt.slice(i + 1, i + 10)) : null;
      if (uni) { const n = parseInt(uni[1] || uni[2], 16); out += n <= 0x10ffff ? String.fromCodePoint(n) : ''; i += uni[0].length; continue; }
      const oct = c === '\\' ? /^[0-7]{1,3}/.exec(fmt.slice(i + 1, i + 4)) : null;
      if (oct) { out += String.fromCharCode(parseInt(oct[0], 8)); i += oct[0].length; continue; }
      if (c === '\\' && i + 1 < fmt.length) { const d = fmt[++i]; out += d in ESC ? ESC[d] : `\\${d}`; continue; }
      if (c === '%' && fmt[i + 1] === '%') { out += '%'; i++; continue; }
      // el especificador se lee desde su lugar, sin copiar el resto del texto en cada `%`
      const largo = c === '%' ? largoDeEspecificadorPrintf(fmt, i + 1) : 0;
      if (largo) {
        if (args[k] !== undefined) { out += fmt[i + largo] === 'b' ? escapesLeidos(args[k])[b] : args[k]; usados = true; }
        k++; i += largo; continue;
      }
      out += c;
    }
  } while (usados && k < args.length && out.length < MAX_ESCONDIDO);
  return out;
}

const TEXTUALES = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'sed', 'awk', 'less', 'cat', 'head', 'tail', 'man', 'echo', 'printf']);
// Claves de cadena de conexión: `Addr`, `Address` y `Network Address` son sinónimos documentados de
// SqlClient y no estaban.
// Un valor que es una llamada de código (`const server = http.createServer(…)` en un `node -e`) no es un servidor:
// una cadena de conexión no lleva paréntesis después de un nombre.
const LLAMADA_DE_CODIGO = /^[A-Za-z_][\w$]*(?:\.[\w$]+)*\(/;            // `$(` no: es una sustitución del shell
// también detrás de un `=` (`--conn=Server=x`, el valor de otra opción)
// `Failover Partner` es el servidor al que el cliente se conecta si el principal no contesta. Las claves de dos palabras
// van con su espacio: escritas juntas son un identificador de código (`const dataSource = new DataSource(o)`)
const CONEXION = /(^|[;"'\s(=])(server|data source|addr|address|network address|failover partner)\s*=\s*("[^"]*"|'[^']*'|[^;"'\s)]+)/gi;
// Las claves cuyo valor nunca es un archivo: `Data Source` sí puede nombrar uno (`Data Source=app.db` es SQLite)
const CLAVE_SOLO_SERVIDOR = /^(?:server|failover partner)$/i;
// La posición del `=` de la clave de un acierto de CONEXION: ahí se sigue buscando cuando la clave es el nombre de una
// asignación (`SERVER=Server=<host>`, `ADDRESS="Server=<host>"`), así la cadena de adentro se lee
const igualDeLaClave = (m) => m.index + m[0].indexOf('=');
// El servidor de una cadena que es esta misma máquina: `.`, `(local)`, `(localdb)\<instancia>`, `[::1]`, `:memory:`, con
// su protocolo delante y su instancia o su puerto detrás. CONEXION corta el valor en el `)`, por eso el paréntesis de
// cierre es opcional. El valor ENTERO: `(localdb).<host>`, `.<host>` o un `.` seguido de otra cosa que no sea un puerto
// (`.,{x},Server=<host>`, el resto de unas llaves que no se abrieron) no son locales y se juzgan
const esServidorLocalDeCadena = (valor) =>
  /^(?:(?:tcp|np|lpc):)?(?:\.|\(local\)?|\(localdb\)?|\[::1\]?|:memory:)(?:\\{1,2}[\w$#-]*)?(?:,\d+)?$/i
    .test(String(valor).trim());
// la cadena como valor de una asignación del principio del comando (`CONN=Server=x dotnet run`, también con la clave
// después de otra: `CONN="Database=a;Server=x"`), que PREFIJOS saca del tramo: se lee con CONEXION, salvo la clave que
// es el nombre de la asignación
// (`SERVER=api.example.com npm start` no cuenta)
// Sólo un id de recurso (`…/providers/Microsoft.Sql/servers/<nombre>`) nombra un servidor: el tipo
// `microsoft.sql/servers/databases` de una consulta de `az graph` no nombra ninguno, y leído como servidor
// frenaba la consulta por un host «databases» que no existe.
const RECURSO_SQL = /providers\/Microsoft\.Sql\/servers\/([A-Za-z0-9-]+)/i;
const URL_SQL = /(?:jdbc:)?(?:sqlserver|mssql|tds|azuresql|ms|odbc\+sqlserver):\/\/(?:[^@/\s]*@)?([A-Za-z0-9._*?{},-]+)/i;
// Un archivo NO es un servidor: `Data Source=app.db` es SQLite, y frenar un `dotnet ef` rutinario es
// cómo muere un control (pase adversarial 2026-09-15, F1).
const PARECE_ARCHIVO = /[\\/]|\.(db|db3|sqlite|sqlite3|mdf|sdf|accdb|mdb|csv|json|xml|udl)$/i;
// Detrás de `algo\`, lo que termina en una extensión de archivo de base es un archivo, tenga los puntos que tenga
// (`app.Development.db`, `app.db.bak`, `app.duckdb`). Ninguna es un final de red.
const EXT_DE_ARCHIVO = /\.(?:db|db3|sqlite|sqlite3|mdf|ldf|ndf|sdf|accdb|mdb|duckdb|litedb|bak|dat|fdb|gdb|realm|json|csv|xml|udl)$/i;
// Con un solo punto y otra extensión, es archivo salvo que termine en un final de red: el de un país o uno de esta
// lista, con un puerto o un punto final opcionales (`acme\-sql.net,1433`). Los de país son los reales: `.kv`, `.sq` o
// `.ds` no lo son, y quedan afuera los que también son extensiones de archivo comunes (`.md`, `.sh`, `.py`, `.pl`,
// `.ps`, `.rs`, `.so`, `.mk`, `.ml`, `.cc`). Con dos o más puntos y sin extensión de base es un dominio
// (`acme\-sql.database.chinacloudapi.cn`) y se juzga, salvo que adentro lleve una extensión de base (`app.db.zip`,
// `app.sqlite.tmp`) o termine en un número (`app.1.2`): eso es un archivo.
const FINALES_DE_PAIS = 'ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by '
  + 'bz ca cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ga gd '
  + 'ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki '
  + 'km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc me mg mh mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne '
  + 'nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pm pn pr pt pw qa re ro ru rw sa sb sc sd se sg si sk sl sm sn sr ss st '
  + 'su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw';
const FIN_DE_RED = (paises) => new RegExp(`\\.(?:${paises.split(' ').join('|')}|com|net|org|edu|gov|mil|int|info|biz|local|`
  + 'localdomain|internal|intranet|corp|lan|home|cloud|dev|app)\\.?(?:,\\d+)?$', 'i');
// detrás de la barra (¿es un archivo?): sin los finales de país que también son extensiones comunes
const FIN_DE_DOMINIO = FIN_DE_RED(FINALES_DE_PAIS);
// delante de la barra (¿es un servidor?): todos, también esos (`sql.acme.pl\app.db` es un servidor con instancia)
const FIN_DE_SERVIDOR = FIN_DE_RED(`${FINALES_DE_PAIS} md sh py pl ps rs so mk ml cc`);
const EXT_DE_BASE_ADENTRO = /\.(?:db|db3|sqlite|sqlite3|mdf|sdf|duckdb|litedb)\./i;
// Lo que el shell resuelve y el freno no puede: `-S "$(cat host.txt)"` no es literal ni es variable
// conocida — caía en una grieta y se descartaba en silencio.
const NO_LITERAL = /\$\(|`|\$\{?[A-Za-z_]/;

const esAz = (tok) => /^az(?:\.cmd|\.exe)?$/i.test(basename(tok)) || esPalabraAz(String(tok));
// Los programas que sólo leen o muestran texto: un borrado nombrado ahí no corre. Sin `sed` ni `awk`, que ejecutan con
// `system()`.
const SOLO_MUESTRAN = new Set([...TEXTUALES].filter((p) => p !== 'sed' && p !== 'awk'));
// Los espacios de nombres de Azure cuyo recurso puede llevarse un servidor o su protección: el grupo (y la suscripción) y
// el candado. Borrarlos por `az resource delete` es lo mismo que `az group delete` y `az lock delete`.
const CONTENEDORES = new Set(['microsoft.resources', 'microsoft.authorization']);

/**
 * Lo que borra un `az resource delete` (los tokens desde `az`): `{ ilegible, servidores, sinServidor }`. `ilegible`: un
 * tipo o un id que no se puede leer (una variable, una sustitución, un comodín, un `-n` sin tipo). `servidores`: los
 * servidores SQL que nombra, para que los clasifique el catálogo. `sinServidor`: un tipo de Microsoft.Sql del que no se
 * sabe el servidor.
 */
// ¿`tok` es la bandera `completa`? az (argparse) acepta una bandera larga abreviada mientras no sea ambigua: `--meth`.
function esBandera(tok, completa, conocidas = []) {
  const x = String(tok || '');
  if (x === completa) return true;
  if (!completa.startsWith('--') || !x.startsWith('--') || x.length < 3 || !completa.startsWith(x)) return false;
  // la abreviatura vale si ninguna otra bandera conocida empieza igual (argparse la rechaza por ambigua)
  return !conocidas.some((c) => c !== completa && c.startsWith(x));
}
// Las banderas largas de `az resource delete` y de `az rest`, para decidir si una abreviatura es ambigua.
const BANDERAS_RESOURCE = ['--ids', '--name', '--namespace', '--resource-type', '--parent', '--resource-group', '--api-version', '--subscription'];
const BANDERAS_REST = ['--method', '--uri', '--url', '--body', '--headers', '--output-file', '--resource', '--skip-authorization-header', '--uri-parameters', '--url-parameters'];

function recursosDeAzResource(t) {
  const out = { ilegible: false, servidores: [], sinServidor: false, contenedor: false };
  const raro = (v) => v === null || v === undefined || v === '' || NO_LITERAL.test(v) || /[*?[\]{}]/.test(v);
  // como az (argparse): gana la última aparición de una bandera repetida
  const valor = (banderas) => {
    let v = null;
    for (let i = 0; i < t.length; i++) {
      if (banderas.some((b) => esBandera(t[i], b, BANDERAS_RESOURCE))) v = t[i + 1] === undefined ? '' : t[i + 1];
      const m = /^(--?[A-Za-z-]+)=(.*)$/.exec(t[i]);
      if (m && banderas.some((b) => esBandera(m[1], b, BANDERAS_RESOURCE))) v = m[2];
    }
    return v;
  };
  const ids = [];
  for (let i = 0; i < t.length; i++) {
    const m = /^(--[A-Za-z-]+)=(.*)$/.exec(t[i]);
    if (m && esBandera(m[1], '--ids', BANDERAS_RESOURCE)) ids.push(m[2]);
    if (!esBandera(t[i], '--ids', BANDERAS_RESOURCE)) continue;
    for (let j = i + 1; j < t.length && !t[j].startsWith('-'); j++) ids.push(t[j]);
  }
  for (const id of ids) {
    const p = /\/providers\/([^/]+)\/[^/]+/i.exec(id);
    if (raro(id) || !p) { out.ilegible = true; continue; }
    if (CONTENEDORES.has(p[1].toLowerCase())) { out.contenedor = true; continue; }
    if (p[1].toLowerCase() !== 'microsoft.sql') continue;
    const s = RECURSO_SQL.exec(id);
    if (s) out.servidores.push(s[1]); else out.sinServidor = true;
  }
  if (ids.length) return out;
  const tipo = valor(['--resource-type']);
  const ns = valor(['--namespace']);
  const nombre = valor(['-n', '--name']);
  const padre = valor(['--parent']);
  if (raro(tipo) || (ns !== null && raro(ns))) { out.ilegible = true; return out; }
  const completo = (ns ? `${ns}/${tipo}` : tipo).toLowerCase();
  if (!/^[a-z0-9.]+\/[a-z0-9/]+$/.test(completo)) { out.ilegible = true; return out; }
  if (CONTENEDORES.has(completo.split('/')[0])) { out.contenedor = true; return out; }
  if (!completo.startsWith('microsoft.sql/')) return out;
  const sub = completo.slice('microsoft.sql/'.length);
  if (sub === 'servers') {
    if (raro(nombre)) out.sinServidor = true; else out.servidores.push(nombre);
  } else {
    const s = padre && /^servers\/([^/]+)/i.exec(padre);
    if (!s || raro(s[1])) out.sinServidor = true; else out.servidores.push(s[1]);
  }
  return out;
}

/** Las palabras de un segmento sin sus redirecciones: el operador suelto se lleva su destino; pegado (`>f`, `2>&1`), sólo él. */
function sinRedirecciones(t) {
  const out = [];
  for (let i = 0; i < t.length; i++) {
    if (/^\d*(?:>>?|<|&>>?|>&|<&|>\|)$/.test(t[i])) { i++; continue; }
    if (/^\d*(?:>>?|<|&>>?|>&|<&|>\|)\S/.test(t[i])) continue;
    out.push(t[i]);
  }
  return out;
}

/**
 * ¿Las palabras escritas de lo que sigue a un programa variable forman un borrado en Azure? `group`, `lock` o `resource`
 * seguidos de `delete`; un subcomando que no se lee seguido de `delete` (`$A $B delete`); o `rest` con el método delete.
 */
function formaBorrado(resto) {
  const b = resto.map((x) => (NO_LITERAL.test(x) ? null : desescapar(x).toLowerCase()));
  if (b.includes('rest') && b.some((x) => x === 'delete' || (x && /^(?:--m[a-z]*|-m)=?delete$/.test(x)))) return true;
  const k = b.indexOf('delete');
  if (k < 0) return false;
  return b.slice(0, k).some((x) => x === null || x === 'group' || x === 'lock' || x === 'resource');
}

// El contenido de un guion que corre un shell (regla d de textosEscondidos, sin la marca de código): sus palabras son
// comandos. Un heredoc que no va a un shell ni a un intérprete (el mensaje de `git commit -F -`) no lo es.
function esGuionDeShell(x, escondidos) {
  const e = escondidos.find((y) => y.texto === x.texto);
  return Boolean(e && e.guion);
}

/**
 * El borrado en Azure que corre el comando, leído de cada segmento: `{ frena: true, que }` si se frena; `{ frena: false }`
 * si borra recursos legibles (los de SQL los decide el paso 4); null si no borra nada en Azure. Texto puro: no lee disco
 * ni ejecuta `az`.
 */
function borradoDeAzure(partes, tokens, PREFIJOS) {
  let visto = null;
  for (let p = 0; p < partes.length; p++) {
    const { texto } = partes[p];
    // el cortador saca `$( … )` de su lugar: lo que sigue a su cierre (`$(command -v az) group delete`) puede llevar
    // adelante un programa que sale de esa sustitución
    const trasSustitucion = p > 0 && /^[)`]$/.test(partes[p - 1].sep);
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    if (!t.length || SOLO_MUESTRAN.has(basename(t[0]).toLowerCase())) continue;
    // sobre el texto del segmento, no por palabra: dentro de un bloque (`%{Remove-AzResourceGroup …}`) o con el módulo
    // adelante (`Az.Resources\Remove-AzResourceGroup`) el cmdlet no queda como palabra suelta
    const cmdlet = (x, re) => re.test(String(x).replace(/^[%{(@$]+/, '').replace(/^[\w.\\]*?(?=(?:Remove|Invoke)-Az)/i, ''));
    if (t.some((x) => cmdlet(x, /^Remove-Az(?:ResourceGroup|ResourceLock|Resource|SqlServer|SqlDatabase)(?![A-Za-z0-9_])/i))) {
      return { frena: true, que: 'con PowerShell (Remove-Az…) un grupo, un recurso, un servidor, una base o un candado' };
    }
    const iInvoke = t.findIndex((x) => cmdlet(x, /^Invoke-AzRestMethod(?![A-Za-z0-9_])/i));
    if (iInvoke >= 0) {
      let m = null;
      for (let j = iInvoke + 1; j < t.length; j++) {
        const pm = /^-m(?:e(?:t(?:h(?:o(?:d)?)?)?)?)?(?::(.*))?$/i.exec(t[j]);
        if (pm) m = pm[1] !== undefined && pm[1] !== '' ? pm[1] : (t[j + 1] === undefined ? '' : t[j + 1]);
      }
      const splat = t.slice(iInvoke + 1).some((x) => /^@[A-Za-z_]/.test(x));
      if ((m === null && splat) || (m !== null && (NO_LITERAL.test(m) || /^delete$/i.test(desescapar(m))))) {
        return { frena: true, que: 'por la API de Azure (Invoke-AzRestMethod con delete) algo que puede ser un grupo o un servidor' };
      }
    }
    // `ssh host '…'`: el comando corre en otra máquina, pero un `az` ahí borra igual en Azure
    if (basename(t[0]).toLowerCase() === 'ssh' && nombraBorradoAzure(texto)) {
      return { frena: true, que: 'por ssh, en otra máquina, algo que puede ser un grupo, un candado o un servidor' };
    }
    // `Invoke-Expression` (`iex`) es el `eval` de PowerShell: su texto se mira con el criterio crudo
    if (/^(?:invoke-expression|iex)$/.test(basename(t[0]).toLowerCase()) && nombraBorradoAzure(texto)) {
      return { frena: true, que: 'con Invoke-Expression algo que puede ser un grupo, un candado o un servidor' };
    }
    const iAzd = t.findIndex((x) => /^azd(?:\.cmd|\.exe)?$/i.test(basename(x)));
    if (iAzd >= 0 && t.slice(iAzd + 1).some((x) => x.toLowerCase() === 'down')) return { frena: true, que: 'con `azd down` los recursos de un entorno, que pueden incluir un servidor' };
    // `awk` y `sed` ejecutan comandos desde su programa (`system()`, `e`): el borrado viaja adentro de un argumento, y se
    // mira el texto del segmento con el criterio crudo
    if (/^(?:g|n|m)?awk$|^g?sed$/.test(basename(t[0]).toLowerCase()) && nombraBorradoAzure(texto)) {
      return { frena: true, que: 'desde un programa de awk o sed algo que puede ser un grupo, un candado o un servidor' };
    }
    // lo que va a una redirección (`> "$OUT"`, `2>&1`) no es un argumento del programa
    const args = sinRedirecciones(t);
    let iAz = args.findIndex(esAz);
    // el programa sale de una variable o de una sustitución (`$A`, `"$X"`, `${X}`, `$(…)`): puede ser cualquier programa, y
    // se juzga como `az` sólo si las palabras escritas forman un borrado (`$A group delete`). Con `az` escrito, lo que no
    // se lee frena.
    const programaVariable = iAz < 0 && args.length > 0 && (NO_LITERAL.test(args[0]) || trasSustitucion);
    if (programaVariable) iAz = NO_LITERAL.test(args[0]) ? 0 : -1;
    else if (iAz < 0) continue;
    const resto = args.slice(iAz + 1);
    if (programaVariable && !formaBorrado(resto)) continue;
    // desescapadas, como las corre el shell: `del\ete` es `delete`
    const bajo = resto.map((x) => desescapar(x).toLowerCase());
    // el subcomando que no se puede leer (sale de una variable o de una sustitución), o el que `xargs` agrega desde la
    // entrada: no se puede probar que no sea un borrado
    const subcomando = [];
    for (const x of resto) { if (x.startsWith('-')) break; subcomando.push(x); }
    if (subcomando.some((x) => NO_LITERAL.test(x))) return { frena: true, que: 'algo que no se puede leer (el subcomando de az sale de una variable)' };
    const agrega = /^(?:g?xargs|parallel|find)$/.test(basename(t[0]).toLowerCase()) || ENVOLTORIO_DE_PARALLEL.test(basename(t[0]).toLowerCase());
    const conMarcador = subcomando.some((x) => /\{\}|^%$|\{[0-9.]*\}/.test(x));
    // sólo el grupo sin verbo (`xargs az group`): el verbo lo agrega la entrada; `az group show -n {}` sí se lee
    const sinVerbo = subcomando.length === 1 && ['group', 'lock', 'resource'].includes(subcomando[0].toLowerCase());
    if (agrega && (!subcomando.length || conMarcador || sinVerbo)) return { frena: true, que: 'algo que no se puede leer (xargs, parallel o find le agregan a az palabras desde la entrada)' };
    const despues = (palabra) => { const k = bajo.indexOf(palabra); return k >= 0 && bajo.indexOf('delete', k + 1) > k; };
    if (despues('group')) return { frena: true, que: 'un grupo de recursos' };
    if (despues('lock')) return { frena: true, que: 'un candado (la protección contra el borrado)' };
    if (bajo.includes('rest')) {
      // el método, en cualquier forma que acepta az: `--method X`, `-m X`, `--method=X`, `-m=X` o `-mX`; uno que sale de
      // una variable no se puede leer y frena
      let metodo = null;
      for (let k = 0; k < resto.length; k++) {
        if ((esBandera(bajo[k], '--method', BANDERAS_REST) || bajo[k] === '-m') && resto[k + 1] !== undefined) metodo = desescapar(resto[k + 1]);
        const largo = /^(--[a-z-]+)=(.+)$/i.exec(resto[k]);
        if (largo && esBandera(largo[1].toLowerCase(), '--method', BANDERAS_REST)) metodo = largo[2];
        const corto = /^-m=?(.+)$/i.exec(resto[k]);
        if (corto && bajo[k] !== '-m' && !/^-m[a-z]+-/.test(bajo[k])) metodo = corto[1];
      }
      if (metodo !== null && (NO_LITERAL.test(metodo) || metodo.toLowerCase() === 'delete')) return { frena: true, que: 'por la API de Azure (az rest con el método delete) algo que puede ser un grupo o un servidor' };
    }
    if (despues('resource')) {
      const r = recursosDeAzResource(resto);
      if (r.contenedor) return { frena: true, que: 'por az resource delete un grupo, una suscripción o un candado' };
      if (r.ilegible || r.sinServidor) return { frena: true, que: 'un recurso del que no se puede leer el tipo o el servidor' };
      visto = { frena: false };
    }
  }
  return visto;
}

/**
 * El servidor de una tubería con nombre, o null si `text` no es una. Con el prefijo `np:` lo es siempre; sin él, sólo la
 * forma `\\<servidor>\pipe\…`: una ruta como `\datos\app.db` no nombra un servidor. Las barras pueden venir dobladas
 * (sin comillas, el shell deja una de cada dos) o sueltas (entre comillas dobles, el shell vuelve `\\` una).
 */
function namedPipeServer(text) {
  const withPrefix = /^np:[\\/]+([^\\/]+)/i.exec(text);
  if (withPrefix) return withPrefix[1].trim();
  const bare = /^\\{2,}([^\\/]+)\\+pipe(?:\\|$)/i.exec(text);
  return bare ? bare[1].trim() : null;
}

/**
 * ¿La clave de conexión está escrita en prosa y no en una cadena de conexión? Se miran TODAS las veces que el tramo
 * escribe esa clave con ese valor, y es prosa sólo si todas lo son. Una vez es prosa si va dentro de una palabra con
 * blancos (un argumento entre comillas: un mensaje, el encargo de una sesión), el valor no termina en una comilla ni en
 * un signo de código (`)`, `,`, `}`), a su valor lo sigue una palabra (que empieza con una letra) y después no hay
 * ningún `;`. «la clave Server= casi nunca …» es prosa; "Server=x;Database=a", "Server=x\mi inst;Database=a",
 * "Server=x", `connect('Server=x' , …)` y `"Server=x, 1433"` son cadenas. La clave va entera (`observer=` no es
 * `server=`). Sin la clave a la vista, se juzga como siempre.
 */
// El tope de apariciones que mira `enProsa` con un contexto: pasado, la clave se juzga como cadena, el lado que frena
const TOPE_DE_PROSA = 2000000;

/**
 * `ctx` (opcional) es para quien la llama muchas veces con las mismas palabras (`{memo: new Map(), info: [], pasos: 0}`):
 * la respuesta de cada clave y valor se recuerda, lo que no cambia de una palabra se mira una vez, y las apariciones
 * miradas tienen un tope. Las copias que abren las llaves son cientos de palabras largas, y mirarlas enteras por cada
 * clave de cada copia crecía con el cuadrado del largo.
 */
function enProsa(t, clave, valor, ctx = null) {
  const k = String(clave).toLowerCase();
  if (!ctx) return enProsaLeida(t, k, valor, null);
  const llave = `${k}\0${valor}`;
  if (!ctx.memo.has(llave)) ctx.memo.set(llave, enProsaLeida(t, k, valor, ctx));
  return ctx.memo.get(llave);
}

function enProsaLeida(t, k, valor, ctx) {
  let vistas = 0;
  for (let n = 0; n < t.length; n++) {
    const palabra = String(t[n]);
    // lo que no cambia de una aparición a otra se mira una vez por palabra: con miles de apariciones en una palabra
    // larga, mirarlo en cada una crecía con el cubo del largo. La búsqueda salta de aparición en aparición en la palabra
    // en minúsculas, salvo que pasarla a minúsculas cambie su largo (unas pocas letras de Unicode): ahí, letra por letra
    // Dónde aparece cada clave en cada palabra también se busca una vez: con un contexto, buscarla de nuevo por cada valor
    // releía enteras las copias que no la tienen
    let info = ctx && ctx.info[n];
    if (!info) {
      const baja = palabra.toLowerCase();
      info = { conBlanco: /\s/.test(palabra), ultimoPuntoYComa: palabra.lastIndexOf(';'), baja, saltar: baja.length === palabra.length, apariciones: new Map() };
      if (ctx) ctx.info[n] = info;
    }
    const { conBlanco, ultimoPuntoYComa, baja, saltar } = info;
    let apariciones = info.apariciones.get(k);
    if (!apariciones) {
      apariciones = [];
      // Si pasarla a minúsculas cambia su largo, la palabra se pasa letra por letra, una vez, a otra del mismo largo: la
      // letra que en minúscula es más de una (`İ`) queda como un NUL, que no está en ninguna clave. La clave (letras de
      // ASCII) sólo coincide con letras que en minúscula son una sola: es lo mismo que comparar cada pedazo en minúsculas
      if (!saltar && info.plana === undefined) {
        let plana = '';
        for (const c of palabra.split('')) { const l = c.toLowerCase(); plana += l.length === 1 ? l : '\0'; }
        info.plana = plana;
      }
      const donde = saltar ? baja : info.plana;
      for (let d = donde.indexOf(k); d >= 0; d = donde.indexOf(k, d + 1)) apariciones.push(d);
      info.apariciones.set(k, apariciones);
    }
    for (const desde of apariciones) {
      if (ctx && ++ctx.pasos > TOPE_DE_PROSA) return false;
      if (/[\p{L}\p{N}_]/u.test(palabra[desde - 1] || '')) continue;
      let i = desde + k.length;
      while (i < palabra.length && /\s/.test(palabra[i])) i++;
      if (palabra[i] !== '=') continue;
      i++;
      while (i < palabra.length && /\s/.test(palabra[i])) i++;
      if (valor && !palabra.startsWith(valor, i)) {
        // el valor entre comillas (`Server="<host>"`) es una cadena: no se saltea, y la otra aparición no la vuelve
        // prosa (`Ser\ver='"<host>"' Ser\ver=<host>" foo"`)
        let q = i;
        while (q < palabra.length && /["'`\s]/.test(palabra[q])) q++;
        if (q > i && /["'`]/.test(palabra.slice(i, q)) && palabra.startsWith(valor, q)) return false;
        continue;
      }
      vistas++;
      if (!conBlanco) return false;                          // sola en su palabra: una cadena
      // el resto del valor, hasta un blanco o un `;`
      while (i < palabra.length && !/[\s;]/.test(palabra[i])) i++;
      if (/['"`)\]},]/.test(palabra[i - 1] || '')) return false;
      let j = i;
      while (j < palabra.length && /\s/.test(palabra[j])) j++;
      if (!(j > i && /\p{L}/u.test(palabra[j] || '') && ultimoPuntoYComa < i)) return false;
    }
  }
  return vistas > 0;
}

/**
 * Una palabra sin las comillas ni las barras que el shell se come, con lo que expande (`$X`, `$(…)`) tal cual: para la
 * palabra que `expandWord` no puede dejar literal, así `agregar` la resuelve con las variables del comando, como al
 * valor escrito sin comillas.
 */
// Con `marcar`, las llaves y comas que el shell no lee como llaves (con barra, `\{`, o entre comillas, `"{"`) salen
// con estas marcas: así la apertura de llaves no las toma por un grupo (`{Server,\{,$Z}=<host>` es `Server=<host>`,
// `{=<host>` y `$Z=<host>`), y después vuelven a ser lo que eran
const LLAVE_CITADA = { '{': '', '}': '', ',': '' };
const SIN_MARCA_DE_LLAVE = (s) => s.replace(/[-]/g, (c) => '{},'[''.indexOf(c)]);
function sinComillasDelShell(raw, { zsh = false, marcar = false, cortarNul = true } = {}) {
  const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const s = String(raw);
  const citado = (x) => (marcar ? x.replace(/[{},]/g, (c) => LLAVE_CITADA[c]) : x);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { out += citado(s[i + 1] || ''); i++; continue; }
    if (c === "'") { const fin = s.indexOf("'", i + 1); out += citado(fin < 0 ? s.slice(i + 1) : s.slice(i + 1, fin)); i = fin < 0 ? s.length : fin; continue; }
    // `$'…'` con sus escapes decodificados: `$'\x53erver='` es `Server=`. Un escape que bash no conoce deja la barra
    // (`\S`) y zsh deja la letra (`S`): con `zsh`, la lectura de zsh
    if (c === '$' && s[i + 1] === "'") {
      let j = i + 2;
      while (j < s.length && s[j] !== "'") j += s[j] === '\\' ? 2 : 1;
      const adentro = s.slice(i + 2, Math.min(j, s.length));
      // el NUL, como en `expandWord` (T-1051): bash corta sólo este pedazo (`Ser$'\0x'ver=` es `Server=`); zsh lo deja y
      // corta la palabra entera al final. Con `cortarNul` falso, sin cortar: el bash 3.2 de macOS no conoce `\u` y
      // `\u0000` no le es un NUL, así que lo que sigue llega al programa (Fable)
      if (zsh) out += citado(sp.decodeAnsiCZsh(adentro));
      else { const d = sp.decodeAnsiC(adentro); const k = cortarNul ? d.indexOf('\0') : -1; out += citado(k < 0 ? d : d.slice(0, k)); }
      i = j; continue;
    }
    if (c === '"') {
      let j = i + 1;
      for (; j < s.length && s[j] !== '"'; j++) {
        if (s[j] === '\\' && '"\\$`'.includes(s[j + 1] || '')) { out += s[j + 1]; j++; } else out += citado(s[j]);
      }
      i = j; continue;
    }
    out += c;
  }
  const nul = zsh && cortarNul ? out.indexOf('\0') : -1;
  return nul < 0 ? out : out.slice(0, nul);
}

/**
 * Si unas llaves sin abrir pueden volver una clave de servidor de CONEXION el tramo pegado a un `=`: el que va desde el
 * último separador de su mismo nivel de llaves (un blanco, `;`, `,`, una comilla, un paréntesis, otro `=`, o la `{`
 * que lo abre). El tramo tiene que tener algo que el shell expande: un grupo con coma, o un rango, con una alternativa
 * con letras y sin blancos a su nivel; una variable (`$X`, `$1`, `${X}`, `$X[1,3]`, `$X:l`), `$(…)` o la comilla
 * invertida. Cada uno vale por cualquier tramo de letras. Lo escrito tiene que calzar, en orden, con la clave: lo del
 * principio con su principio, y lo del final con su final. `Ser{1,2,…,600,ver}=`, `{r..t}er{…}=`, `Ser$A{…}=` y
 * `$1er{…}=` pueden. No pueden `x{a,b}…=1`, `{1,2,…,600}=`, un tramo de sólo variables (`${pass}=`), unas llaves sin
 * coma (`{spawn}`) ni un bloque de código con blancos en cada alternativa. Un `=` dentro de grupos
 * (`Ser{v{er=<host>,x},y}`) se mira también con lo de delante de cada grupo, hasta 4 niveles y 64 letras por nivel. Una clave de
 * dos palabras, con la primera en el tramo de antes o con el blanco escapado. Y todo se mira dos veces: con `$(…)` y
 * la comilla invertida como algo que se expande, y con lo de adentro como comando (`x=$(dotnet run Ser{ver,a}=…)`).
 * Cada pasada es lineal: cada letra está en a lo sumo 17 tramos (más de 16 niveles de llaves cuenta como que puede).
 */
const CLAVES_DE_SERVIDOR = ['server', 'data source', 'addr', 'address', 'network address', 'failover partner'];
// lo que el shell expande en un tramo: el final de una variable o de una sustitución, desde su `$`
function finDeExpansion(t, i) {
  const c = t[i + 1];
  if (c === '(') {
    let nivel = 0;
    for (let j = i + 1; j < t.length; j++) {
      if (t[j] === '(') nivel++;
      else if (t[j] === ')') { nivel--; if (nivel === 0) return j + 1; }
    }
    return t.length;
  }
  if (c === undefined || c === '{') return -1;            // `${…}` es un grupo de llaves: lo lee el tramo
  let j;
  if (/[a-z_]/.test(c)) { j = i + 2; while (j < t.length && /\w/.test(t[j])) j++; }
  else if (/[0-9@*#?!-]/.test(c)) j = i + 2;
  else return -1;
  // lo que zsh le agrega a una variable: un índice (`$X[1,3]`, buscado en 64 letras) o un modificador (`$X:l`)
  for (;;) {
    if (t[j] === '[') {
      let k = j + 1;
      while (k < t.length && k - j <= 64 && t[k] !== ']') k++;
      if (t[k] !== ']') break;
      j = k + 1;
    } else if (t[j] === ':' && /[a-z&]/.test(t[j + 1] || '')) { j += 2; while (j < t.length && /[a-z]/.test(t[j])) j++; }
    else break;
  }
  return j;
}
// si el grupo que abre en i puede quedar vacío: tiene una coma a su nivel y una alternativa sin letras ni números a su
// nivel, cuyos grupos de adentro también pueden quedar vacíos (`{,}`, `{{,1},2}`, `{';',1}`). Devuelve dónde termina
// (-1 sin cierre). Cada nivel lee sólo lo suyo y salta los grupos de adentro: lineal. Más de 16 niveles: puede
function grupoVaciable(t, i, b, prof = 0) {
  if (prof > 16) {
    let nivel = 0;
    for (let j = i; j < b; j++) {
      if (t[j] === '\\') { j++; continue; }
      if (t[j] === '{') nivel++;
      else if (t[j] === '}') { nivel--; if (nivel === 0) return { fin: j + 1, vacia: true }; }
    }
    return { fin: -1, vacia: false };
  }
  let coma = false;
  let vacia = false;
  let nula = true;
  for (let j = i + 1; j < b; j++) {
    const x = t[j];
    if (x === '\\') { j++; if (/[a-z0-9]/.test(t[j] || '')) nula = false; continue; }
    if (x === '{') {
      const g = grupoVaciable(t, j, b, prof + 1);
      if (g.fin < 0) return g;
      if (!g.vacia) nula = false;
      j = g.fin - 1;
      continue;
    }
    if (x === ',' || x === '}') {
      if (nula) vacia = true;
      nula = true;
      if (x === '}') return { fin: j + 1, vacia: coma && vacia };
      coma = true;
      continue;
    }
    if (/[a-z0-9]/.test(x)) nula = false;
  }
  return { fin: -1, vacia: false };
}
// las piezas del tramo [a, b): lo escrito entre lo que se expande
function piezasDelTramo(t, a, b) {
  const pedazos = [''];
  let comodines = 0;
  let vacios = 0;
  const cortes = [];                                       // los grupos que pueden cortar la palabra (8 como mucho)
  let muchosCortes = false;
  let grupoConLetras = false;
  let empiezaEscrito = true;
  const comodin = (i, hasta) => {
    if (i === a || (i === a + 1 && t[a] === '$')) empiezaEscrito = false;
    comodines++;
    pedazos.push('');
    return hasta - 1;
  };
  for (let i = a; i < b; i++) {
    const c = t[i];
    if (c === '$' && t[i + 1] === '{') continue;          // el `$` de `${…}`: el grupo que sigue es la variable
    if (c === '\x60') { const k = t.indexOf('\x60', i + 1); i = comodin(i, k < 0 || k >= b ? b : k + 1); continue; }
    if (c === '{') {
      // un grupo se abre si tiene una coma a su nivel, es un rango o es de una variable (`${X}`); si no (`{spawn}`,
      // `{x}`) el shell lo deja escrito. Vale por letras si alguna alternativa tiene letras y ningún blanco a su nivel:
      // las de un bloque de código (`{\n  if (x) continue;\n  const a = 1, b = 2;\n}`) tienen blancos todas
      let nivel = 0;
      let rango = false;
      let coma = false;
      let limpia = false;
      let hasta = -1;
      // `sep`: la alternativa trae un `;` o un blanco a su nivel; `cola`: letras o números después del último. Con un
      // separador y sin cola (`{';',1}`, `{'App=x; ',1}`), lo que sigue al grupo puede empezar una clave nueva
      let corta = false;
      let cortaConBlanco = false;
      // con cola (`{';Ser',1}`), la clave nueva puede empezar con ella: su texto, sin comillas (4 como mucho), o
      // `colaLibre` si no se sabe (un grupo de adentro o una variable después del separador)
      const colas = [];
      let colaLibre = false;
      const nueva = () => ({ largo: 0, letras: false, blanco: false, sep: false, cola: false, ultimoBlanco: false, texto: '' });
      let alt = nueva();
      const cierraAlternativa = () => {
        if (alt.largo && alt.letras && !alt.blanco) limpia = true;
        if (alt.sep && !alt.cola) { corta = true; if (alt.ultimoBlanco) cortaConBlanco = true; }
        if (alt.sep && alt.cola) { if (alt.texto !== null && colas.length < 4) colas.push(alt.texto); else colaLibre = true; }
        alt = nueva();
      };
      const separa = (x) => { alt.sep = true; alt.cola = false; alt.ultimoBlanco = /\s/.test(x); alt.texto = ''; };
      const sumaCola = (x) => {
        if (!alt.sep || x === '\'' || x === '"') return;
        // lo de un grupo de adentro (`{';'{Ser,1},2}`) o una variable: una cola que no se sabe
        if (nivel > 1 || x === '$' || x === '\x60') { alt.texto = null; if (x !== '{' && x !== '}' && x !== ',') alt.cola = true; }
        else if (alt.texto !== null) alt.texto += x;
      };
      for (let j = i; j < b; j++) {
        const x = t[j];
        if (x === '\\') {
          const y = t[j + 1] || '';
          if (/[\s;]/.test(y)) separa(y);
          else { if (nivel === 1 && /[a-z0-9]/.test(y)) alt.cola = true; sumaCola(y); }
          j++;
          alt.largo += 2;
          continue;
        }
        if (x === '{') { nivel++; if (nivel === 1) continue; }
        else if (x === '}' && nivel === 1) { cierraAlternativa(); hasta = j + 1; break; }
        else if (x === '}') nivel--;
        else if (nivel === 1 && x === ',') { coma = true; cierraAlternativa(); continue; }
        else if (nivel === 1 && x === '.' && t[j + 1] === '.') rango = true;
        alt.largo++;
        // el separador cuenta en cualquier nivel (`{{';',1},2}`); la cola, sólo a su nivel: lo de un grupo de adentro
        // puede no salir
        if (/[\s;]/.test(x)) separa(x);
        else { if (nivel === 1 && /[a-z0-9]/.test(x)) alt.cola = true; sumaCola(x); }
        if (/\s/.test(x)) { if (nivel === 1) alt.blanco = true; }
        else if (/[a-z$]/.test(x)) alt.letras = true;
      }
      // sin cierre (no debería pasar: el tramo tiene sus llaves parejas): lo que queda va escrito, de una vez
      if (hasta < 0) { pedazos[pedazos.length - 1] += t.slice(i, b); break; }
      // sin coma el shell no abre el grupo (`for(;;){i++;}`): no corta. Más de 8 cortes: puede
      if ((corta || colas.length || colaLibre) && coma) {
        if (cortes.length < 8) cortes.push({ desde: i, hasta, vacio: corta, blanco: cortaConBlanco, colas, colaLibre });
        else muchosCortes = true;
      }
      const variable = t[i - 1] === '$';
      if (!(variable || ((rango || coma) && limpia))) {
        // un grupo sin letras que puede quedar vacío (`{,}`, `{2,}`) no deja nada escrito: se saltea y se pegan los
        // lados, sin un comodín (el `\s{2,}=` de una expresión regular no es `s…=`)
        if (coma && grupoVaciable(t, i, b).vacia) { vacios++; i = hasta - 1; continue; }
        pedazos[pedazos.length - 1] += t.slice(i, hasta);
        i = hasta - 1;
        continue;
      }
      if (limpia && !variable) grupoConLetras = true;      // `${pass}` es una variable: su nombre no se escribe
      i = comodin(i, hasta);
      continue;
    }
    if (c === '$') { const hasta = finDeExpansion(t, i); if (hasta > i) { i = comodin(i, hasta); continue; } }
    if (c === '\\') { i++; if (i < b) pedazos[pedazos.length - 1] += t[i]; continue; }
    pedazos[pedazos.length - 1] += c;
  }
  return { pedazos, comodines, vacios, cortes, muchosCortes, grupoConLetras, empiezaEscrito };
}
// si las piezas pueden ser la clave. `libre`: su principio no es el de la clave (un tramo cortado)
function calzaClave(pz, clave, libre = false) {
  const { pedazos, comodines } = pz;
  const empiezaEscrito = pz.empiezaEscrito && !libre;
  if (!comodines) return libre ? clave.endsWith(pedazos[0]) : clave === pedazos[0];
  const terminaEscrito = pedazos[pedazos.length - 1] !== '';
  const escritos = pedazos.filter((x, k) => x !== '' || k === 0 || k === pedazos.length - 1);
  let pos = 0;
  for (let k = 0; k < escritos.length; k++) {
    const f = escritos[k];
    if (k === 0 && empiezaEscrito) { if (!clave.startsWith(f)) return false; pos = f.length; continue; }
    if (k === escritos.length - 1 && terminaEscrito) return clave.length - f.length >= pos && clave.endsWith(f);
    if (f === '') continue;
    const j = clave.indexOf(f, pos);
    if (j < 0) return false;
    pos = j + f.length;
  }
  return true;
}
// el tramo [a, b) pegado a un `=`. `forzado`: está dentro de un grupo que se abre (`{…=…,…}`), aunque no tenga nada
// más que se expanda
function tramoArmaClave(t, a, b, forzado = false, libre = false) {
  const pz = piezasDelTramo(t, a, b);
  if (pz.muchosCortes) return true;
  // la palabra de antes, para las claves de dos palabras: tras un blanco, desde el separador anterior de su mismo
  // nivel de llaves (64 letras como mucho; `da{ta,x} source=`)
  let antes = [null];
  if (!libre && /\s/.test(t[a - 1] || '')) {
    let k = a - 2;
    let nivel = 0;
    for (; k >= 0 && a - 2 - k < 64; k--) {
      if (t[k] === '}') nivel++;
      else if (t[k] === '{') { if (nivel === 0) break; nivel--; }
      else if (nivel === 0 && /[\s;,"'()|&<>=]/.test(t[k])) break;
    }
    antes = palabrasDesdeLosCortes(t, k + 1, a - 1);
  }
  if (antes.some((x) => piezasArmanClave(pz, x, forzado, libre))) return true;
  // un grupo que puede dejar un `;` o un blanco (`x{';',1}{…,Server}=`): lo que lo sigue es una clave nueva, ya
  // expandida; tras un blanco, con lo de delante del grupo como la primera palabra (`Data{' ',1}Sou{…,rce}=`), que
  // también puede empezar en un corte anterior (`x{';',1}Data{' ',1}Sou{…,rce}=`)
  return pz.cortes.some((c) => {
    const primeras = c.blanco && !libre ? palabrasDesdeLosCortes(t, a, c.desde) : [null];
    return lecturasDesdeElCorte(t, c, b).some((resto) => primeras.some((x) => piezasArmanClave(resto, x, true, false)));
  });
}
// lo que sigue al corte c hasta b: sin nada delante si el grupo puede dejar el separador solo; con la cola delante
// (`{';Ser',1}ver=`); o con lo que no se sabe delante, como un comodín
function lecturasDesdeElCorte(t, c, b) {
  const resto = piezasDelTramo(t, c.hasta, b);
  const lecturas = c.vacio ? [resto] : [];
  for (const cola of c.colas) lecturas.push({ ...resto, pedazos: [cola + resto.pedazos[0], ...resto.pedazos.slice(1)], empiezaEscrito: true });
  if (c.colaLibre) lecturas.push({ ...resto, pedazos: ['', ...resto.pedazos], comodines: resto.comodines + 1, empiezaEscrito: false });
  return lecturas;
}
// las lecturas de la palabra [a, b): entera, y desde cada grupo que puede cortarla
function palabrasDesdeLosCortes(t, a, b) {
  const pz = piezasDelTramo(t, a, b);
  return [pz, ...pz.cortes.flatMap((c) => lecturasDesdeElCorte(t, c, b))];
}
// si las piezas (con la palabra de antes, para las claves de dos palabras) pueden ser una clave de servidor
function piezasArmanClave(pz, antes, forzado, libre) {
  const conLetras = (x) => x && (x.grupoConLetras || x.pedazos.some((y) => /[a-z]/.test(y)));
  const seExpande = (x) => x.comodines || x.vacios;
  const unaPalabra = (seExpande(pz) || forzado) && conLetras(pz);
  const dosPalabras = antes && (seExpande(pz) || seExpande(antes) || forzado) && (conLetras(pz) || conLetras(antes));
  // sólo variables, sin una letra escrita ni un grupo con letras (`${pass}=`, `$!`): el código está lleno de esos
  if (!unaPalabra && !dosPalabras) return false;
  return CLAVES_DE_SERVIDOR.some((clave) => {
    // también `data\ sou{rce,x}`: el blanco escapado va escrito
    if (unaPalabra && calzaClave(pz, clave, libre)) return true;
    const blanco = clave.indexOf(' ');
    if (blanco < 0 || !dosPalabras) return false;
    return calzaClave(antes, clave.slice(0, blanco)) && calzaClave(pz, clave.slice(blanco + 1), libre);
  });
}
// el final de lo de delante de un grupo, de 64 letras como mucho: si el corte cae dentro de otro grupo, desde su cierre
function colaDeDelante(t, desde, hasta) {
  if (hasta - desde <= 64) return { texto: t.slice(desde, hasta), libre: false };
  let x = t.slice(hasta - 64, hasta);
  let nivel = 0;
  let corte = 0;
  for (let k = 0; k < x.length; k++) {
    if (x[k] === '{') nivel++;
    else if (x[k] === '}') { if (nivel === 0) corte = k + 1; else nivel--; }
  }
  x = x.slice(corte);
  return { texto: x, libre: true };
}
function pasadaDeClaves(t, saltarSustituciones) {
  const inicios = [0];                                     // por nivel de llaves, dónde empieza el tramo de ahora
  const aperturas = [-1];                                  // por nivel, dónde está la `{` que lo abrió
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '\\') { i++; continue; }
    if (c === '$' && t[i + 1] !== '(' && t[i + 1] !== '{') {
      const f = finDeExpansion(t, i);                      // una variable con su índice (`$X[1,3]`): la coma no corta
      if (f > i) { i = f - 1; continue; }
    }
    if (saltarSustituciones && c === '$' && t[i + 1] === '(') { i = finDeExpansion(t, i) - 1; continue; }
    if (saltarSustituciones && c === '\x60') { const k = t.indexOf('\x60', i + 1); i = k < 0 ? t.length : k; continue; }
    if (c === '{') {
      if (inicios.length > 16) return true;
      inicios.push(i + 1);
      aperturas.push(i);
    } else if (c === '}') {
      if (inicios.length > 1) { inicios.pop(); aperturas.pop(); }
    } else if (c === '=') {
      const d = inicios.length - 1;
      if (tramoArmaClave(t, inicios[d], i)) return true;
      // dentro de grupos, la clave puede empezar antes de cada llave: lo de delante de cada grupo, de adentro hacia
      // afuera y hasta 4 niveles, más esta alternativa
      let acumulado = t.slice(inicios[d], i);
      for (let k = d - 1; k >= 0 && k >= d - 4; k--) {
        const cola = colaDeDelante(t, inicios[k], aperturas[k + 1]);
        acumulado = cola.texto + acumulado;
        if (tramoArmaClave(acumulado, 0, acumulado.length, true, cola.libre)) return true;
        if (cola.libre || acumulado.length > 1024) break;
      }
      inicios[d] = i + 1;
    } else if (/[\s;,"'()|&<>\x60]/.test(c)) inicios[inicios.length - 1] = i + 1;
  }
  return false;
}
function puedeArmarUnaClave(palabra) {
  const t = String(palabra).toLowerCase();
  return pasadaDeClaves(t, true) || pasadaDeClaves(t, false);
}

// Lo que PREFIJOS saca delante del programa además de las asignaciones: después de estos, una asignación sigue siendo
// del principio del comando
const PREFIJOS_SUELTOS = new Set(['sudo', 'env', 'time', 'nohup', 'command', 'exec', 'nice', 'builtin', 'then', 'do',
  'else', 'elif', 'if', 'while', 'until', '!']);
const PALABRA_DE_ASIGNACION = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * Las claves de servidor de las cadenas de conexión de un tramo como le llegan al programa: el shell junta los pedazos
 * pegados de cada palabra y se come las comillas y las barras (`Server=""<host>`, `"Server="<host>`, `Ser\ver=<host>`,
 * `Server=$''<host>` son `Server=<host>`). Se parte el tramo ENTERO: partido antes en asignaciones y resto, una clave
 * con su espacio entre comillas (`CONN=Failover' 'Partner=<host>`) quedaba cortada en dos.
 *
 * Sólo las palabras con comillas, barras, llaves o `$`: las demás el shell no las rearma y la lectura del texto crudo
 * ya las vio iguales. Cada una se lee de hasta tres formas, y se juzga lo que nombre cualquiera:
 *   - la de `expandWord`, si queda literal y en 16 alternativas o menos (más se recortarían: el host de la 17 pasaba);
 *   - si la de `expandWord` no alcanzó (no quedó literal, o con comodines), sin comillas ni barras y con lo que el shell
 *     expande tal cual (`sinComillasDelShell`): un comodín de zsh
 *     (`#`, `^`, `~`) vuelve la palabra entera un `*` para `expandWord`, y una variable o unas llaves la dejan sin
 *     leer; así `agregar` resuelve la variable con las del comando o juzga desconocido lo que no se sabe;
 *   - con `$`, la de las variables que el comando no define vacías y las que define resueltas: una variable vacía en
 *     medio de la clave (`Ser${NADA}ver=<host>`) la esconde.
 * En las asignaciones del principio, la clave del principio de la palabra es el nombre de la variable
 * (`SERVER=api.example.com npm start`), y su valor se sigue leyendo (`SERVER=Server=<host>`).
 * @returns {{valor:string, clave:string}[]}
 */
function conexionesComoLasArmaElShell(texto, vars, expandir) {
  const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const budget = new sp.ExpansionBudget(64);
  // si no se puede partir en palabras, el tramo entero se lee como una sola: nunca se saltea
  let crudas;
  try { crudas = sp.splitWords(String(texto || '')); } catch { crudas = [String(texto || '')]; }
  // Las expansiones en el lugar de la clave (lo que les sigue es el resto de la clave y su `=`): `Ser${X}ver=`,
  // `${X:-Server}=`, `Ser$1ver=`. Ahí se leen de tres formas: vacías (una variable sin definir, un posicional fuera de
  // un guion, `${X:-}`), con el valor por omisión que escriben (`${X:-Server}`) y resueltas con lo que el comando
  // define. Las de otro lugar (el valor: `Server=$H,1433`) quedan como están, y `agregar` las resuelve como siempre
  // Las de más adentro primero (`${X:-${Y:-Server}}`): una pasada por cada nivel, hasta 8. El lugar de la clave se
  // mira con las demás expansiones quitadas (`Ser${X}v${Y}er=`, `$A$B=`) y con las llaves que cierran una de afuera
  const REF = /\$\{[^${}]*\}|\$(?:[A-Za-z_]\w*|\d+|[@*#?!-])/g;
  // Es `/^[A-Za-z }]*=/` sobre `s.slice(desde)` sin las expansiones (`/\$\{[^}]*\}|\$(?:[A-Za-z_]\w*|\d+|[@*#?!-])/g`,
  // que a diferencia de REF también toma las que tienen otra adentro), para cada `desde` de una vez:
  // `delante[p]` dice si, leyendo desde `p` y salteando cada expansión que empieza ahí, se llega a un `=` pasando sólo
  // por letras, espacios y `}`. Una vuelta de atrás para adelante; releer el resto de la palabra por cada expansión
  // crecía con el cuadrado del largo, y un comando largo con muchas variables pasaba el reloj del freno sin juzgarse
  const claveDelante = (s) => {
    const n = s.length;
    const cierre = new Int32Array(n + 2).fill(-1);     // la próxima `}` desde i
    const finPalabra = new Int32Array(n + 1).fill(n);  // el fin de `\w*` desde i
    const finCifras = new Int32Array(n + 1).fill(n);   // el fin de `\d*` desde i
    for (let i = n - 1; i >= 0; i--) {
      cierre[i] = s[i] === '}' ? i : cierre[i + 1];
      finPalabra[i] = /\w/.test(s[i]) ? finPalabra[i + 1] : i;
      finCifras[i] = /\d/.test(s[i]) ? finCifras[i + 1] : i;
    }
    const delante = new Uint8Array(n + 1);
    for (let p = n - 1; p >= 0; p--) {
      const c = s[p];
      const d = s[p + 1] || '';
      let fin = -1;                                     // el fin de la expansión que empieza en p, si empieza una
      if (c === '$') {
        if (d === '{') fin = cierre[p + 2] >= 0 ? cierre[p + 2] + 1 : -1;
        else if (/[A-Za-z_]/.test(d)) fin = finPalabra[p + 1];
        else if (/\d/.test(d)) fin = finCifras[p + 1];
        else if (d && '@*#?!-'.includes(d)) fin = p + 2;
      }
      if (fin > p) delante[p] = delante[fin];
      else if (c === '=') delante[p] = 1;
      else if (/[A-Za-z }]/.test(c)) delante[p] = delante[p + 1];
    }
    return delante;
  };
  const resuelta = (ref) => {
    let r = null;
    try { r = expandir(ref, vars); } catch { r = null; }
    return r !== null && r !== undefined && !NO_LITERAL.test(String(r)) ? String(r) : ref;
  };
  // `${X:-v}`, `${X-v}`, `${X:=v}`, `${X=v}` valen `v` sin la variable; `${X:+v}`, `${X+v}`, `v` con ella
  const porOmision = (ref) => {
    const d = /^\$\{[A-Za-z_]\w*:?[-=+]([^}]*)\}$/.exec(ref);
    return d ? d[1] : ref;
  };
  const lecturasDeLaClave = (s) => [() => '', porOmision, resuelta].map((f) => {
    let x = s;
    for (let n = 0; n < 8; n++) {
      const antes = x;
      const delante = claveDelante(antes);
      x = x.replace(REF, (ref, off) => (delante[off + ref.length] ? f(ref) : ref));
      if (x === antes) break;
    }
    return x;
  }).filter((x) => x !== s);
  // Las llaves que el shell abre, en una lectura que las dejó sin abrir (`Ser{ver,a,…}=<host>` con más de 16
  // alternativas, o con una variable al lado): de a un grupo por vuelta, hasta 256 palabras. Pasado eso (el código de
  // un heredoc, lleno de llaves), cada grupo se abre solo, con los demás como están: una clave partida por UN grupo se
  // sigue viendo. Las de una expansión (`${…}`) no se abren
  // Un grupo es una `{` con su `}` pareja y una coma a su mismo nivel. Una llave sin coma (`{x}`, `{}`) el shell la deja
  // literal, y no corta el grupo de afuera: `{Server,{x},$Z}=<host>` es `Server=<host>`, `{x}=<host>` y `$Z=<host>`.
  // La de una expansión (`${…}`) no se abre y su coma no cuenta. Un solo recorrido con una pila, sin volver atrás:
  // lineal en el largo. Salen primero los PLANOS (sin otra llave adentro), en orden, y después los que tienen llaves
  // adentro, en el orden en que cierran. Los planos son los que se abrían antes de leer los de adentro: si van primero,
  // los nuevos no les gastan los topes (`{1,{x},2,…,600}"; "Ser{ver,x}=<host>` se seguía viendo y se sigue viendo)
  // Un rango `{a..b}` o `{a..b..paso}` como lo abren zsh y bash 3.2 (la unión): números, con el relleno de ceros que
  // pide un extremo con un cero delante, o un carácter (`Serve{r..r}=<host>` es `Server=<host>`). Si uno de los dos lo
  // deja como está, también va así. null si no es un rango, o si da más de 256: ahí queda como está, como antes
  // Un tope que se pasa (más de 256 palabras, 16 vueltas, un rango de más de 256) deja llaves sin abrir: `recorte` lo
  // anota, y una palabra recortada con un `=` cuenta como un servidor desconocido (T-1057)
  let recorte = false;
  const rangoDeLlaves = (contenido) => {
    const num = /^([-+]?\d+)\.\.([-+]?\d+)(?:\.\.([-+]?\d+))?$/.exec(contenido);
    const car = /^([^\\-])\.\.([^\\-])(?:\.\.([-+]?\d+))?$/.exec(contenido);
    const serie = (a, b, paso) => {
      const p = Math.abs(paso) || 1;
      const n = Math.floor(Math.abs(b - a) / p) + 1;
      if (!(n <= 256)) { recorte = true; return null; }
      return Array.from({ length: n }, (_, k) => a + (b >= a ? k * p : -k * p));
    };
    if (num) {
      const [, a, b, paso] = num;
      const lista = serie(parseInt(a, 10), parseInt(b, 10), paso === undefined ? 1 : parseInt(paso, 10));
      if (!lista) return null;
      const ancho = /^[-+]?0\d/.test(a) || /^[-+]?0\d/.test(b) ? Math.max(a.length, b.length) : 0;
      const fmt = (v) => (v < 0 ? '-' : '') + String(Math.abs(v)).padStart(ancho ? ancho - (v < 0 ? 1 : 0) : 0, '0');
      const out = new Set(lista.map(fmt));
      for (const v of lista) out.add(String(v));                                 // bash 3.2 no rellena
      if (paso !== undefined || contenido.includes('+')) out.add(`{${contenido}}`);
      return [...out];
    }
    if (car && !(/\d/.test(car[1]) && /\d/.test(car[2]))) {
      // con paso lo abre bash 4 o más (zsh y bash 3.2 lo dejan como está)
      const lista = serie(car[1].codePointAt(0), car[2].codePointAt(0), car[3] === undefined ? 1 : parseInt(car[3], 10));
      if (!lista) return null;
      const out = lista.map((c) => String.fromCodePoint(c));
      if (car[3] !== undefined || !(/[a-zA-Z]/.test(car[1]) && /[a-zA-Z]/.test(car[2]))) out.push(`{${contenido}}`);
      return out;
    }
    return null;
  };
  // Los rangos, como los grupos con llaves adentro, no se abrían antes: van con éstos, después de los planos
  const PARECE_RANGO = /^(?:[-+]?\d+\.\.[-+]?\d+|[^\\]\.\.[^\\])(?:\.\.[-+]?\d+)?$/;
  const PARECE_RANGO_ACA = /(?:[-+]?\d+\.\.[-+]?\d+|[^\\]\.\.[^\\])(?:\.\.[-+]?\d+)?/y;
  const gruposDeLlaves = (x, tope, soloPlanos = false) => {
    const pila = [];
    const planos = [];
    const conLlaves = [];
    for (let i = 0; i < x.length && planos.length < tope; i++) {
      if (x[i] === '{') {
        if (pila.length) pila[pila.length - 1].plano = false;
        pila.push({ ini: i, expansion: x[i - 1] === '$', coma: false, plano: true });
      } else if (x[i] === ',' && pila.length) pila[pila.length - 1].coma = true;
      else if (x[i] === '}' && pila.length) {
        const g = pila.pop();
        if (g.expansion || soloPlanos && !g.coma) continue;
        if (!g.coma) {
          // un rango de 256 o menos entra en 26 caracteres entre sus llaves: lo más largo ni se copia
          if (!g.plano || conLlaves.length >= tope) continue;
          if (i - g.ini > 27) {
            // un rango tan largo no se abre (`{r..r..0000000000000000000001}`): queda anotado como un tope pasado.
            // Se mira en el mismo texto, sin copiarlo
            PARECE_RANGO_ACA.lastIndex = g.ini + 1;
            const r = PARECE_RANGO_ACA.exec(x);
            if (r && r.index + r[0].length === i) recorte = true;
            continue;
          }
          const contenido = x.slice(g.ini + 1, i);
          const alts = PARECE_RANGO.test(contenido) ? rangoDeLlaves(contenido) : null;
          if (alts) conLlaves.push({ ini: g.ini, fin: i, alts });
        } else if (g.plano) planos.push({ ini: g.ini, fin: i });
        else if (!soloPlanos && conLlaves.length < tope) conLlaves.push({ ini: g.ini, fin: i });
      }
    }
    return planos.concat(conLlaves).slice(0, tope);
  };
  const grupoDeLlaves = (x, soloPlanos) => gruposDeLlaves(x, 1, soloPlanos)[0] || null;
  // Las alternativas de un grupo: lo que separan sus comas de su mismo nivel. Las de una llave de adentro (`${X:-a,b}`,
  // o un grupo que se abre aparte) no lo parten. Entre `ini` y `fin` las llaves están parejas: la pila las cerró todas
  const alternativas = (x, g) => {
    if (g.alts) return g.alts;
    const out = [];
    let nivel = 0;
    let desde = g.ini + 1;
    for (let i = g.ini + 1; i < g.fin; i++) {
      if (x[i] === '{') nivel++;
      else if (x[i] === '}') nivel--;
      else if (x[i] === ',' && nivel === 0) { out.push(x.slice(desde, i)); desde = i + 1; }
    }
    out.push(x.slice(desde, g.fin));
    return out;
  };
  const cadaGrupoSolo = (s) => {
    const out = [];
    for (const g of gruposDeLlaves(s, 512)) {
      if (out.length >= 512) break;
      // el tope también dentro del grupo: uno plano con miles de comas (un JSON en un heredoc) no hace miles de copias
      for (const alt of alternativas(s, g)) {
        if (out.length >= 512) break;
        out.push(s.slice(0, g.ini) + alt + s.slice(g.fin + 1));
      }
    }
    return out;
  };
  // De a un grupo por vuelta en cada palabra, hasta 16 vueltas y 256 palabras; `desbordo` dice si llegó al tope, y
  // entonces `lista` es la última vuelta entera
  const abrirEnVueltas = (inicio, soloPlanos) => {
    let lista = inicio;
    for (let vuelta = 0; vuelta < 16; vuelta++) {
      let abrio = false;
      const nueva = [];
      for (const x of lista) {
        const g = grupoDeLlaves(x, soloPlanos);
        if (!g) { nueva.push(x); continue; }
        abrio = true;
        for (const alt of alternativas(x, g)) {
          if (nueva.length >= 256) { recorte = true; return { lista, desbordo: true }; }
          nueva.push(x.slice(0, g.ini) + alt + x.slice(g.fin + 1));
        }
      }
      lista = nueva;
      if (!abrio) return { lista, desbordo: false };
    }
    // 16 vueltas y todavía quedan grupos en alguna palabra
    if (lista.some((x) => grupoDeLlaves(x, soloPlanos))) recorte = true;
    return { lista, desbordo: false };
  };
  // En dos fases. La primera abre sólo los grupos planos: es la lectura de antes de mirar los de adentro, y lo que da
  // se lee siempre. La segunda sigue desde ahí con los que tienen llaves adentro, y lo que da se SUMA: un grupo nuevo
  // nunca le quita a la primera fase lo que ya veía (`{$,}{Ser,a}ver=<host>` seguido de un grupo grande con `{x}`).
  // Al llegar al tope también se lee la última vuelta entera y cada grupo solo
  const abrirLlaves = (s) => {
    const planos = abrirEnVueltas([s], true);
    if (planos.desbordo) return planos.lista.concat(cadaGrupoSolo(s));
    const todos = abrirEnVueltas(planos.lista, false);
    const out = new Set(planos.lista);
    for (const x of todos.lista) out.add(x);
    if (todos.desbordo) for (const x of cadaGrupoSolo(s)) out.add(x);
    return [...out];
  };
  const palabras = [];
  let llavesSinAbrir = false;
  // sin repetidas: unas llaves con la misma alternativa muchas veces (`{a,a,…}`) dan cientos de copias iguales de una
  // palabra larga, y cada una se volvía a leer entera
  const yaSumadas = new Set();
  const sumar = (w, esPrefijo, conLlaves = false) => {
    const llave = `${esPrefijo ? 1 : 0}${conLlaves ? 1 : 0}${w}`;
    if (yaSumadas.has(llave)) return;
    yaSumadas.add(llave);
    palabras.push({ w, esPrefijo, conLlaves });
  };
  let delPrincipio = true;
  for (let k = 0; k < crudas.length; k++) {
    const raw = crudas[k];
    let esPrefijo = false;
    if (delPrincipio) {
      if (PALABRA_DE_ASIGNACION.test(raw)) esPrefijo = true;
      else if (PREFIJOS_SUELTOS.has(raw)) continue;
      else if (raw === 'timeout') { k++; continue; }
      else delPrincipio = false;
    }
    if (!/["'\\{$]/.test(raw)) continue;
    let e = null;
    try { e = sp.expandWord(raw, { budget }); } catch { e = null; }
    const literal = e && !e.unknown && !e.undecidable && !e.exhausted && e.patterns.length <= 16;
    if (literal) for (const p of e.patterns) sumar(sp.patternToLiteral(p), esPrefijo);
    // leída entera y sin comodines, la de `expandWord` alcanza: con llaves, la otra lectura las juzgaría desconocidas
    if (literal && !e.glob) continue;
    recorte = false;
    // cortadas en el NUL como bash y zsh, y también sin cortar (un shell que no lee ese escape como NUL): sólo suman
    const lecturas = new Set([sinComillasDelShell(raw), sinComillasDelShell(raw, { zsh: true }),
      sinComillasDelShell(raw, { cortarNul: false }), sinComillasDelShell(raw, { zsh: true, cortarNul: false })]);
    for (const l of [...lecturas]) if (l.includes('$')) for (const x of lecturasDeLaClave(l)) lecturas.add(x);
    for (const l of lecturas) {
      // estas lecturas conservan las llaves sin abrir (`{Server=<host>,$X}`): con llaves, la clave también va detrás de
      // `{` o `,`. Sin llaves, una coma delante no hace una cadena (`jdwp=transport=dt_socket,server=y`)
      // una llave de la palabra, no la de una expansión (`${PORT}`)
      const conLlaves = /(^|[^$])\{/.test(l);
      sumar(l, esPrefijo, conLlaves);
      if (!conLlaves) continue;
      const abiertas = abrirLlaves(l);
      for (const a of abiertas) if (a !== l) sumar(a, esPrefijo);
    }
    // las llaves o comas con barra o entre comillas no son llaves para el shell: con ellas, las llaves se abren también
    // en la lectura que las marca, y lo que da se suma (`{Server,\{,$Z}=<host>`, `{a\},Server,$Z}=<host>`)
    if (/[\\'"]/.test(raw) && /[{},]/.test(raw)) {
      const marcadas = new Set([sinComillasDelShell(raw, { marcar: true }), sinComillasDelShell(raw, { zsh: true, marcar: true })]);
      for (const l of [...marcadas]) if (l.includes('$')) for (const x of lecturasDeLaClave(l)) marcadas.add(x);
      for (const l of marcadas) {
        if (!/[-]/.test(l) || !/(^|[^$])\{/.test(l)) continue;
        for (const a of abrirLlaves(l)) {
          const w = SIN_MARCA_DE_LLAVE(a);
          if (!lecturas.has(w)) sumar(w, esPrefijo);
        }
      }
    }
    // un tope pasado deja alternativas sin leer: si las letras de una clave aparecen en orden antes de un `=`, una de
    // ellas puede armarla (`Ser{1,2,…,600,ver}=<host>`). Un tope que se pasa no deja pasar sin mirar; una palabra sin
    // esas letras (`x{a,b}{c,d}…{q,r}=1`, el código de un heredoc) sigue pasando
    if (recorte && [raw, ...lecturas].some(puedeArmarUnaClave)) llavesSinAbrir = true;
  }
  const todas = palabras.map(({ w }) => w);
  // las mismas palabras para cada clave de cada copia: `enProsa` recuerda lo ya mirado (ver su `ctx`)
  const prosa = { memo: new Map(), info: [], pasos: 0 };
  const out = [];
  const vistos = new Set();
  const reLiteral = new RegExp(CONEXION.source, 'gi');
  // lo de CONEXION después de su primer grupo (lo que va delante de la clave), con `,` y `{` sumados delante
  const reConLlaves = new RegExp('(^|[;"\'\\s(=,{])' + CONEXION.source.slice(CONEXION.source.indexOf(')') + 1), 'gi');
  for (const { w, esPrefijo, conLlaves } of palabras) {
    const re = conLlaves ? reConLlaves : reLiteral;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(w))) {
      if (esPrefijo && m.index === 0 && !m[1]) { re.lastIndex = igualDeLaClave(m); continue; }
      let valor = sinComillas(m[3]).trim();
      if (enProsa(todas, m[2], valor, prosa)) continue;
      // CONEXION corta el valor en el `)`: el de `(local)` y `(localdb)` se lee entero, hasta el `;`, así lo de detrás
      // del paréntesis (`(localdb).<host>`) se juzga y el nombre local no lo tapa
      if (/^(?:(?:tcp|np|lpc):)?\((?:local|localdb)$/i.test(valor) && w[m.index + m[0].length] === ')') {
        const despues = w.slice(m.index + m[0].length);
        let fin = 0;
        while (fin < despues.length && !/[;"'\s]/.test(despues[fin])) fin++;
        valor += despues.slice(0, fin);
      }
      // un archivo con espacio en el nombre (`Data Source=data\my app.db`) es una sola palabra: se lee hasta el `;`
      if (!/^["']/.test(m[3]) && valor.includes('\\')) {
        const despues = w.slice(m.index + m[0].length);
        let fin = 0;
        while (fin < despues.length && !';"\')'.includes(despues[fin])) fin++;
        const entero = (valor + despues.slice(0, fin)).trim();
        const partes = entero.split('\\');
        const archivoConEspacio = partes.length >= 2 && !partes.some((x) => x.includes('/'))
          && !FIN_DE_SERVIDOR.test(partes[0]) && partes.slice(1).some((x) => /\s/.test(x)) && /\.[a-z0-9]+$/i.test(partes[partes.length - 1]);
        if (entero !== valor && archivoConEspacio) valor = entero;
      }
      // sin repetidas: miles de claves iguales en cientos de copias eran millones de servidores para juzgar
      const llave = `${m[2].toLowerCase()}\0${valor}`;
      if (!vistos.has(llave)) { vistos.add(llave); out.push({ valor, clave: m[2] }); }
    }
  }
  // el servidor de lo que quedó sin abrir no se sabe: una sustitución, que ninguna variable del comando resuelve
  if (llavesSinAbrir) out.push({ valor: '$(llaves sin abrir: demasiadas alternativas)', clave: 'Server' });
  return out;
}

// Las claves de servidor de una cadena de conexión, sin comillas y con un solo blanco en el medio
const CLAVE_DE_SERVIDOR = /^(?:server|data source|addr|address|network address|failover partner)$/i;
// Las otras claves de una cadena de conexión de SqlClient: una palabra con un `;` que lleva alguna escrita tal cual es una
// cadena
const CLAVE_DE_CADENA = /^(?:database|initial catalog|user id|uid|user|password|pwd|integrated security|trusted_connection|encrypt|trustservercertificate|trust server certificate|connect timeout|connection timeout|multipleactiveresultsets|application name|persist security info|pooling|authentication)$/i;
// Lo que puede traer una expansión del shell: el filtro barato antes de leer la palabra (`paresDeLaPalabra` dice si de
// verdad expande: entre comillas simples no)
const EXPANSION = /\$[({[A-Za-z_0-9@*#?!-]|`|[<>]\(/;
// Una clave cuyo final, leído de alguna forma, es la del servidor: sola o detrás de un blanco (`echo Server`, `%s Server`).
// Detrás de otro signo no (`&address` es un parámetro de una dirección, `.server` un campo de jq)
// (también detrás de un `:` que la pega a una opción, como acepta esClaveDeServidor con la clave escrita: `-p:Server${X}`)
const TERMINA_EN_CLAVE_DE_SERVIDOR = /(?:^|[\s:])(?:server|data source|addr|address|network address|failover partner)$/;
// Las piezas de una sustitución, hasta cuántos niveles de una adentro de otra se leen
const MAX_NIVELES_DE_SUSTITUCION = 8;

/**
 * Los pares `clave=valor` de una palabra del shell como los ve el programa que la recibe: cortados en cada `;` y en cada
 * `=` que no estén dentro de una expansión (`$(…)`, comillas invertidas, `<(…)`, `${…}`). Las comillas no cortan: el
 * shell se las come y la cadena queda pegada (`"Database=a;"Server=x` es `Database=a;Server=x`). La clave va desde el
 * corte anterior y el valor hasta el corte siguiente (así cada pedazo se mira una vez: con el valor hasta el `;`, una
 * palabra de miles de `=` sin `;` se miraba con el cuadrado de su largo). Cada par dice si su clave y su valor expanden
 * algo de verdad: lo de adentro de comillas simples o de `$'…'` no expande. Adentro de comillas dobles, una comilla
 * simple es un carácter, también en unas llaves (`"${X:-'}"`). Un `\=` o un `\;` sin comillas cortan: el programa recibe
 * el signo. Un `$'…'` con un escape que da un `=` o un `;` (`$'\x3d'`) se reescribe entre comillas simples con lo que
 * da, y la palabra se lee otra vez. Si las comillas no cierran (el shell no la aceptaría), la palabra se lee otra vez
 * sin ellas, y valen los pares de las dos lecturas.
 * @returns {{clave:string, valor:string, primero:boolean, claveExpande:boolean, valorExpande:boolean, conPuntoYComa:boolean}[]}
 */
function paresDeLaPalabra(raw, sinComillas = false, reescrita = false) {
  const s = String(raw);
  const pila = [];                                   // 'sq', 'ansi', 'dq', 'sub', 'paren', 'bt', 'param'
  // por cada nivel de la pila, ¿lo más cercano que lo encierra (salteando las llaves) son comillas dobles?; y cuántos
  // niveles son expansiones. Se llevan al meter y al sacar: recorrer la pila en cada signo crecía con el cuadrado
  const dobles = [];
  let niveles = 0;
  const esExpansion = (k) => k === 'sub' || k === 'bt' || k === 'param';
  const meter = (k) => {
    pila.push(k);
    dobles.push(k === 'param' ? dobles.length > 0 && dobles[dobles.length - 1] : k === 'dq');
    if (esExpansion(k)) niveles++;
  };
  const sacar = () => { if (esExpansion(pila.pop())) niveles--; dobles.pop(); };
  const enDobles = () => dobles.length > 0 && dobles[dobles.length - 1];
  const cortes = [];
  const expansiones = [];                            // dónde empieza cada expansión de verdad
  const reescrituras = [];
  const corta = (c, i) => { if ((c === ';' || c === '=') && niveles === 0) cortes.push({ i, c }); };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const n = s[i + 1];
    const k = pila[pila.length - 1];
    if (k === 'sq') { if (c === "'") sacar(); else corta(c, i); continue; }
    if (k === 'ansi') { if (c === '\\') i++; else if (c === "'") sacar(); else corta(c, i); continue; }
    if (c === '\\') {
      if (k === 'dq' && !(n === '$' || n === '`' || n === '"' || n === '\\' || n === '\n')) continue;   // la barra queda
      if (n === ';' || n === '=') corta(n, i + 1);
      i++;
      continue;
    }
    if (k === 'bt') { if (c === '`') sacar(); continue; }
    if (c === '$' && (n === '(' || n === '{' || n === '[')) {
      expansiones.push(i);
      if (n !== '[') meter(n === '(' ? 'sub' : 'param');
      i++;
      continue;
    }
    if (c === '$' && n !== undefined && /[A-Za-z_0-9@*#?!-]/.test(n)) { expansiones.push(i); continue; }
    if (c === '`') { expansiones.push(i); meter('bt'); continue; }
    // entre comillas dobles `<(…)` no es una sustitución de proceso, pero se cuenta como una: del lado seguro, un valor
    // así (`"Server=>(echo <host>)"`) no es un servidor que se pueda leer
    if (k === 'dq') {
      if (c === '"' && !sinComillas) sacar();
      else if ((c === '<' || c === '>') && n === '(') expansiones.push(i);
      else corta(c, i);
      continue;
    }
    if (!sinComillas && c === '$' && n === "'" && !enDobles()) {
      if (!reescrita) {
        let f = i + 2;
        while (f < s.length && s[f] !== "'") f += s[f] === '\\' ? 2 : 1;
        const cuerpo = s.slice(i + 2, f);
        const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
        const bash = sp.decodeAnsiC(cuerpo);
        const zsh = sp.decodeAnsiCZsh(cuerpo);
        const entreSimples = (x) => `'${x.replace(/'/g, "'\\''")}'`;
        if (cuerpo.includes('\\') && f < s.length && (/[;=]/.test(bash) || /[;=]/.test(zsh))) {
          reescrituras.push({ desde: i, hasta: f + 1, bash: entreSimples(bash), zsh: entreSimples(zsh) });
        }
      }
      meter('ansi');
      i++;
      continue;
    }
    if (!sinComillas && c === "'" && !enDobles()) { meter('sq'); continue; }
    if (!sinComillas && c === '"') { meter('dq'); continue; }
    if ((c === '<' || c === '>') && n === '(' && !enDobles()) { expansiones.push(i); meter('sub'); i++; continue; }
    if (k === 'param') { if (c === '}') sacar(); else corta(c, i); continue; }
    if (k === 'sub' || k === 'paren') {
      if (c === '(') meter('paren');
      else if (c === ')') sacar();
      continue;
    }
    corta(c, i);
  }
  // la palabra con cada `$'…'` reescrito como lo lee bash, y como lo lee zsh: valen los pares de las dos
  if (reescrituras.length) {
    const reescribir = (cual) => {
      let nueva = '';
      let desde = 0;
      for (const r of reescrituras) { nueva += s.slice(desde, r.desde) + r[cual]; desde = r.hasta; }
      return nueva + s.slice(desde);
    };
    const comoBash = reescribir('bash');
    const comoZsh = reescribir('zsh');
    const pares = paresDeLaPalabra(comoBash, sinComillas, true);
    return comoZsh === comoBash ? pares : pares.concat(paresDeLaPalabra(comoZsh, sinComillas, true));
  }
  const conPuntoYComa = cortes.some((x) => x.c === ';');
  const out = [];
  let desde = 0;
  let primero = true;
  let e = 0;                                          // la primera expansión que todavía no quedó atrás
  const expandeEntre = (a, b) => {
    while (e < expansiones.length && expansiones[e] < a) e++;
    return e < expansiones.length && expansiones[e] < b;
  };
  for (let j = 0; j < cortes.length; j++) {
    const { i, c } = cortes[j];
    if (c === '=') {
      const fin = j + 1 < cortes.length ? cortes[j + 1].i : s.length;
      const claveExpande = expandeEntre(desde, i);
      const valorExpande = expandeEntre(i + 1, fin);
      out.push({ clave: s.slice(desde, i), valor: s.slice(i + 1, fin), primero, claveExpande, valorExpande, conPuntoYComa });
      primero = false;
    }
    desde = i + 1;
  }
  if (!sinComillas && pila.some((x) => x === 'sq' || x === 'dq' || x === 'ansi')) return out.concat(paresDeLaPalabra(s, true, reescrita));
  return out;
}

/** La clave escrita tal cual, leída como la deja bash y como la deja zsh (`$'\Server'` es `\Server` en bash y `Server` en zsh). */
function lecturasDeLaClaveEscrita(clave) {
  // y sin ninguna comilla: el corte de un `;` entre comillas simples deja la clave siguiente empezando a mitad de unas
  // comillas (`'Database=a;'"Server=…"` da la clave `'"Server`)
  const lecturas = new Set([sinComillasDelShell(clave), sinComillasDelShell(clave, { zsh: true }), String(clave).replace(/\$'/g, "'").replace(/['"\\]/g, '')]);
  // y con la comilla que pudo quedar abierta delante del corte (`'Database=a;'$'\\x53erver'=…` da la clave
  // `'$'\\x53erver'`, que el shell lee `Server`)
  for (const abierta of ["'", '"']) {
    for (const zsh of [false, true]) {
      try { lecturas.add(sinComillasDelShell(abierta + clave, { zsh })); } catch { /* sin lectura con esa comilla */ }
    }
  }
  return [...lecturas].map((l) => l.replace(/\s+/g, ' ').trim());
}

/**
 * ¿Es la clave del servidor? Entera, o detrás de un `:` que la pega a una opción (`/cs:Server=…`, `-p:Server=…`): pegada,
 * sin blancos delante ni justo detrás de los dos puntos (`/cs:Data Source=…` sí). Con un blanco es un mensaje
 * (`fix: server=…`), no una opción.
 */
function esClaveDeServidor(clave) {
  return lecturasDeLaClaveEscrita(clave).some((l) => {
    if (CLAVE_DE_SERVIDOR.test(l)) return true;
    const dos = l.lastIndexOf(':');
    const resto = l.slice(dos + 1);
    return dos > 0 && !/\s/.test(l.slice(0, dos)) && !/^\s/.test(resto) && CLAVE_DE_SERVIDOR.test(resto);
  });
}

/**
 * ¿La clave, que el shell arma con una expansión, puede ser la del servidor? Se lee de tres formas y alcanza con una:
 * cada sustitución por su texto (`$(echo Server)` → `echo Server`) o por su texto sin la primera palabra (lo que
 * imprime un `echo`: `Ser$(echo ver)` → `Server`), y cada variable por el valor que le da el comando, por su valor por
 * omisión (`${X:-Server}`) o vacía (`Ser${NADA}ver`). Las de más adentro primero, hasta 8 niveles. Lo que sigue a la
 * clave (un `;` del final de la sustitución, un blanco) no cuenta.
 */
// Unas llaves del shell que la lectura de la clave no resuelve: con un operador que no es el del valor por omisión
// (`${K%x}`, `${K:0:6}`, `${A[0]}`), con # o ! delante, o un parámetro especial (`${1}`, y la marca `${@}` de una
// sustitución de más adentro que ya quedó sin leer)
const SIN_LEER_ADENTRO = /\$\{(?:[#!]?(?:[A-Za-z_]\w*|\d+|[@*?$!-])(?:[%#/,^@[]|:(?![-=+?]))|[#!][A-Za-z_]\w*\}|(?:\d+|[@*?$!-])\})/;

// Las claves de servidor que una clave armada puede terminar siendo (las de TERMINA_EN_CLAVE_DE_SERVIDOR)
const CLAVES_QUE_TERMINAN_EN_SERVIDOR = ['server', 'data source', 'addr', 'address', 'network address', 'failover partner'];

/**
 * ¿Puede una clave con pedazos sin leer terminar en una clave de servidor? Cada pedazo que el shell expande y el freno
 * no leyó (unas llaves del shell, una sustitución con paréntesis adentro, una comilla invertida, un `<(…)`) es un
 * comodín; lo escrito queda tal cual. Calza si, desde el principio o desde un `;` o un `:` escrito, el resto
 * puede ser una clave de servidor entera (un texto escrito delante y un blanco no se descartan: la clave es todo). Sin pedazos sin leer, no calza (eso lo lee la lectura de siempre).
 */
function calzaConComodines(resto) {
  const t = String(resto).replace(/\$\(\([^()]*\)\)/g, '0');     // una aritmética da un número
  const piezas = [];                                                  // { comodin } o { letra }
  let hay = false;
  const cierre = (i, abre, cierra) => {                               // el cierre que le corresponde, o -1
    let n = 0;
    for (let j = i; j < t.length; j++) {
      if (t[j] === abre) n++;
      else if (t[j] === cierra && --n === 0) return j;
    }
    return -1;
  };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    // unas llaves del shell: un nombre (o #, ! delante) seguido de su cierre o de un operador; `${obj.campo}` no es eso
    if (c === '$' && t[i + 1] === '{' && /^[#!]?(?:[A-Za-z_]\w*|\d+|[@*?$!-])(?:[}:%#/,^@[]|$)/.test(t.slice(i + 2, i + 80))) {
      const j = cierre(i + 1, '{', '}');
      i = j < 0 ? t.length - 1 : j; piezas.push({ comodin: true }); hay = true; continue;
    }
    // una `$(` sin cerrar sigue hasta el final (del lado seguro); un `<(` o `>(` sin cerrar no es una sustitución de
    // proceso, es texto (el `=>(` de una función flecha)
    if ((c === '$' || c === '<' || c === '>') && t[i + 1] === '(') {
      const j = cierre(i + 1, '(', ')');
      if (j >= 0 || c === '$') { i = j < 0 ? t.length - 1 : j; piezas.push({ comodin: true }); hay = true; continue; }
    }
    if (c === '`') {
      const j = t.indexOf('`', i + 1);
      i = j < 0 ? t.length - 1 : j; piezas.push({ comodin: true }); hay = true; continue;
    }
    piezas.push({ letra: c.toLowerCase() });
  }
  if (!hay) return false;
  // los comodines seguidos son uno solo: si no, un patrón que no calza prueba todas las reparticiones y cuelga
  for (let k = piezas.length - 1; k > 0; k--) if (piezas[k].comodin && piezas[k - 1].comodin) piezas.splice(k, 1);
  // los cortes: el principio y cada `;` o `:` escrito; desde el final, mientras lo escrito alcance para una clave
  const largo = Math.max(...CLAVES_QUE_TERMINAN_EN_SERVIDOR.map((k) => k.length));
  let escritas = 0;
  for (let corte = piezas.length; corte >= 0; corte--) {
    const p = piezas[corte];
    const esCorte = corte === 0 || (p && p.letra !== undefined && /[;:]/.test(p.letra));
    if (p && p.letra !== undefined && corte < piezas.length) escritas++;
    if (escritas > largo + 1) break;
    if (!esCorte) continue;
    const desde = corte === 0 && !(p && p.letra !== undefined && /[;:]/.test(p.letra)) ? 0 : corte + 1;
    const cola = piezas.slice(desde);
    if (!cola.some((q) => q.comodin)) continue;
    const patron = new RegExp('^' + cola.map((q) => (q.comodin ? '[^]*' : q.letra.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))).join('') + '$');
    if (CLAVES_QUE_TERMINAN_EN_SERVIDOR.some((k) => patron.test(k))) return true;
  }
  return false;
}

function claveQuePuedeSerDelServidor(clave, vars) {
  // el valor de una variable, con ella misma adentro como comodín: `line="$line $b=…"` usa el valor de antes, que no
  // se sabe (`K="${K}ver"` puede dar `Server`); leída otra vez, la lectura crecería en cada vuelta y gastaría los niveles
  const propio = (v) => String(vars[v]).replace(new RegExp('\\$(?:' + v + '\\b|\\{' + v + '\\})', 'g'), () => '${@}');
  const leer = (s, conPrimera, vacias, recortar = false) => {
    let x = String(s);
    let quieto = false;
    for (let n = 0; n < 8 && !quieto; n++) {
      const antes = x;
      // recortada: sólo el primer comando, sin su tubería ni sus redirecciones (`$(echo Server | cat)` imprime `Server`)
      const primero = (a) => (recortar ? a.replace(/\s*(?:\|\||&&|[|;&<>]|\d+>)[^]*$/, '') : a);
      // una sustitución con algo que no se lee adentro (`$(echo -n ${K%x})`) es entera un comodín (`${@}`, que
      // calzaConComodines toma por tal): lo que imprime puede ser cualquier cosa
      const sust = (_, adentro) => (SIN_LEER_ADENTRO.test(adentro) ? '${@}'
        : conPrimera ? primero(adentro) : primero(adentro).replace(/^\s*\S+\s*/, ''));
      x = x.replace(/\$\(([^()]*)\)/g, sust).replace(/`([^`]*)`/g, sust).replace(/[<>]\(([^()]*)\)/g, sust)
        .replace(/\$\{([A-Za-z_]\w*)(?::?[-=+?]([^{}]*))?\}/g, (_, v, omision) => (vacias ? '' : v in vars ? propio(v) : omision || ''))
        .replace(/\$([A-Za-z_]\w*)/g, (_, v) => (!vacias && v in vars ? propio(v) : ''));
      quieto = x === antes;
    }
    // lo que quedó sin leer puede ser la clave del servidor (del lado seguro): cada pedazo sin leer es un comodín, y si
    // con eso una clave de servidor calza (`Ser${K%x}`, `${A[0]}`, `$( (echo Server) )`), la clave puede ser esa.
    // Una aritmética `$((i))` o una plantilla de JavaScript `${obj.campo}` no son pedazos del shell sin leer
    if (calzaConComodines(x.replace(/['"\\]/g, '').trim())) return 'server';
    if (!quieto && /\$\{|\$\(|`|[<>]\(/.test(x)) return 'server';
    return x.replace(/['"\\]/g, '').replace(/\s+/g, ' ').replace(/[;\s]+$/, '').trim().toLowerCase();
  };
  return [leer(clave, true, false), leer(clave, false, false), leer(clave, false, true), leer(clave, false, false, true)]
    .some((l) => TERMINA_EN_CLAVE_DE_SERVIDOR.test(l));
}

/**
 * Los servidores de una cadena de conexión que el shell arma con una expansión, leídos en las palabras del comando con las
 * sustituciones adentro (T-1045). El lector parte el comando en tramos y saca las sustituciones a otro tramo: sin
 * comillas, `Server=$(echo <host>)` dejaba la clave sin valor, y entre comillas el blanco de adentro de la sustitución
 * hacía que la cadena pareciera prosa; una clave armada (`$(echo Server)=<host>`, `$CLAVE=<host>`) no se veía nunca.
 *   - clave de servidor escrita tal cual y valor que expande: el valor, que `agregar` resuelve con las variables del
 *     comando o juzga desconocido (lo que no es literal se trata como producción);
 *   - clave que expande y puede ser la del servidor (`claveQuePuedeSerDelServidor`), o en una palabra que es una cadena
 *     (con un `;` y otra clave de cadena escrita tal cual): el valor, como si la clave fuera la del servidor;
 *   - cualquier otra clave que expande (`-e "$K=<valor>"`): el valor sólo si está escrito tal cual, y frena sólo si es un
 *     servidor declarado de producción (`soloSiProduccion`). Juzgarlo entero frenaba todo `-e "$K=valor"`.
 * Lo que corre adentro de una sustitución también se lee, como comando, hasta 8 niveles
 * (`R=$(dotnet ef … "Server=$(echo <host>)")`). Ahí un `echo` o un `printf` imprimen la palabra del comando de afuera:
 * su clave de servidor con un valor escrito tal cual también se juzga (`--connection $(true; echo Server=<host>)`).
 * Las herramientas de texto no cuentan (salvo esas dos adentro de una sustitución), ni el nombre de una asignación del
 * principio del comando (`SERVER=$(…) npm start`), ni el destino de una redirección (`>cat dotnet …` corre dotnet).
 * @returns {{valor:string, clave:string|null, soloSiProduccion:boolean}[]}
 */
// Los programas cuyas palabras `NOMBRE=valor` son asignaciones de variables, no cadenas (`export SERVER=$(hostname)`,
// `make ADDRESS=$(pwd) all`)
const DECLARAN_VARIABLES = new Set(['export', 'declare', 'typeset', 'local', 'readonly', 'make', 'gmake']);

function conexionesConExpansion(textoEntero, vars, nivel = 0, imprimeParaAfuera = false, crudas = {}) {
  const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const out = [];
  // más hondo no se lee: lo que no se leyó y puede tener un par es un servidor desconocido
  const DESCONOCIDO = { valor: '$(…)', clave: null, soloSiProduccion: false };
  if (nivel > MAX_NIVELES_DE_SUSTITUCION) return /=|\$'/.test(String(textoEntero || '')) ? [DESCONOCIDO] : out;
  let segs;
  // lo que el lector no puede partir y puede tener un par es un servidor desconocido, como lo de más hondo
  try { segs = sp.segmentos(String(textoEntero || ''), { keepSubst: true }); } catch { return /=|\$'/.test(String(textoEntero || '')) ? [DESCONOCIDO] : out; }
  for (const { texto } of segs) {
    if (!EXPANSION.test(texto) && !imprimeParaAfuera) continue;
    let fichas;
    try { fichas = sp.lexWords(texto); } catch { fichas = [{ type: 'word', raw: texto }]; }
    // las palabras sin las redirecciones ni sus destinos
    // (una `=(…)` de zsh corre aunque sea el destino: se guarda aparte para leerla por dentro)
    const palabras = [];
    const deZsh = [];
    // la palabra de un here-string (`<<<`) no es un archivo: es lo que el programa lee. Se mira como una palabra más,
    // y nunca como una asignación (`<<<Server=$(…) dotnet run`)
    const deHereString = [];
    let destino = false;
    let hereString = false;
    for (const f of fichas) {
      // el lector deja el destino en la palabra que sigue
      if (f.type === 'redir') { destino = f.op !== '<<<'; hereString = f.op === '<<<'; continue; }
      if (f.type === 'word' && f.raw.startsWith('=(')) deZsh.push(f.raw);
      if (destino) { destino = false; continue; }
      if (hereString) { hereString = false; if (f.type === 'word') deHereString.push(f.raw); continue; }
      if (f.type === 'word') palabras.push(f.raw);
    }
    let delPrincipio = true;
    let prog = '';
    const lista = [];
    for (let k = 0; k < palabras.length; k++) {
      const raw = palabras[k];
      let asignacion = false;
      if (delPrincipio) {
        if (PALABRA_DE_ASIGNACION.test(raw)) asignacion = true;
        else if (PREFIJOS_SUELTOS.has(raw)) continue;
        else if (raw === 'timeout') { k++; continue; }
        else { delPrincipio = false; prog = basename(sinComillasDelShell(raw)); }
      }
      lista.push({ raw, asignacion });
    }
    for (const raw of deHereString) lista.push({ raw, asignacion: false });
    for (const x of lista) if (DECLARAN_VARIABLES.has(prog) && PALABRA_DE_ASIGNACION.test(x.raw)) x.asignacion = true;
    // el valor crudo de cada variable que el comando arma con una expansión (`K=$(echo Server)`): el lector de las
    // variables del comando corta ese valor en el primer blanco, y la clave `$K` se leía vacía
    for (const { raw, asignacion } of lista) {
      if (!asignacion) continue;
      const igual = raw.indexOf('=');
      const valor = raw.slice(igual + 1);
      if (EXPANSION.test(valor)) crudas[raw.slice(0, igual)] = valor;
      else delete crudas[raw.slice(0, igual)];
    }
    // `eval` vuelve a leer sus palabras como un comando: se leen otra vez sin ninguna comilla (las de afuera ya
    // expandieron lo que llevan, aunque adentro haya unas simples: `eval "x 'S=$(…)'"`)
    if (prog === 'eval') {
      const desde = lista.findIndex((x) => !x.asignacion);
      const cuerpo = lista.slice(desde + 1).map((x) => String(x.raw).replace(/['"]/g, '')).join(' ');
      if (cuerpo) out.push(...conexionesConExpansion(cuerpo, vars, nivel + 1, false, crudas));
    }
    const imprime = prog === 'echo' || prog === 'printf';
    const textual = TEXTUALES.has(prog) && !(imprimeParaAfuera && imprime);
    // lo que corre adentro de cada sustitución del tramo, como comando: lo que imprime es una palabra de este tramo, salvo
    // que este tramo sea una herramienta de texto
    let adentro = [];
    try { adentro = sp.substitutions(texto); } catch { adentro = []; if (/=|\$'/.test(texto)) out.push(DESCONOCIDO); }
    // la de zsh `=(…)`: el lector la deja en la palabra
    for (const raw of deZsh) {
      try { adentro.push(...sp.substitutions(`$${raw.slice(1)}`)); } catch { if (/=|\$'/.test(raw)) out.push(DESCONOCIDO); }
    }
    for (const cuerpo of adentro) out.push(...conexionesConExpansion(cuerpo, vars, nivel + 1, !TEXTUALES.has(prog) || (imprimeParaAfuera && imprime), crudas));
    if (textual) continue;
    for (const { raw, asignacion } of lista) {
      // sin un `=` escrito puede haber uno en un escape de `$'…'` (`$'\x3d'`)
      if ((!raw.includes('=') && !raw.includes("$'")) || (!EXPANSION.test(raw) && !(imprimeParaAfuera && imprime))) continue;
      const pares = paresDeLaPalabra(raw);
      const esCadena = pares.some((p) => p.conPuntoYComa && !p.claveExpande
        && lecturasDeLaClaveEscrita(p.clave).some((l) => CLAVE_DE_CADENA.test(l) || CLAVE_DE_SERVIDOR.test(l)));
      for (const p of pares) {
        if (asignacion && p.primero) continue;                   // el nombre de la variable, no una clave
        const valor = sinComillasDelShell(p.valor).trim();
        if (!valor) {
          // la clave impresa sola adentro de una sustitución: el valor lo imprime otro comando (`$(echo -n Server=; echo
          // <host>)`), y ése no se puede leer
          if (!p.claveExpande && imprimeParaAfuera && imprime && esClaveDeServidor(p.clave)) out.push(DESCONOCIDO);
          continue;
        }
        if (!p.claveExpande) {
          // la clave del servidor escrita tal cual: con un valor que expande, o lo que imprime un echo adentro de una
          // sustitución (el freno de los tramos no mira esas herramientas)
          if (esClaveDeServidor(p.clave) && (p.valorExpande || (imprimeParaAfuera && imprime))) {
            out.push({ valor, clave: lecturasDeLaClaveEscrita(p.clave)[0], soloSiProduccion: false });
          }
          continue;
        }
        if (esCadena || claveQuePuedeSerDelServidor(p.clave, { ...vars, ...crudas })) out.push({ valor, clave: null, soloSiProduccion: false });
        else if (!p.valorExpande) out.push({ valor, clave: null, soloSiProduccion: true });
      }
    }
  }
  return out;
}

/** @returns {{host:string|null, crudo:string, via:string}[]} los servidores que el comando nombra */
// Una asignación del comando, con lo que tiene delante capturado: un separador, una llave o una palabra del shell
// (`then H=x`), y `export`, `declare`, `typeset`, `readonly` o `local` con sus opciones. Lee más formas que
// `variablesDelComando` (shell-parse.js): las que ésta no ve también cambian el valor que ve un uso. Sólo blancos de
// renglón tras el separador: con `\s*`, una tira de renglones vacíos se volvía a recorrer desde cada uno
const ASIGNACION_DEL_COMANDO = /(^|[;&|\n({]|\b(?:then|else|elif|do)\b)[ \t]*(?:(?:export|declare|typeset|readonly|local)(?:[ \t]+-[A-Za-z]+)*[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s;&|)]*)/g;
// `A=1 H=x`: otra asignación pegada a la anterior
const ASIGNACION_PEGADA = /^[ \t]+([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s;&|)]*)/;
// `for H in a b` (también `select` y el `foreach` de zsh), y `read H` con lo que lee (un here-string o nada que se conozca)
const FOR_DEL_COMANDO = /\b(?:for|select|foreach)\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:in\b([^;\n]*)|\(([^)]*)\))/g;
// `${H:=x}` y `${H=x}`: asignan sólo si H estaba vacía o sin definir, así que el valor puede ser ése o el de antes. El
// valor admite un nivel de llaves (`${H:=${Y}}`) y se lee hasta el próximo `${`: una tira de `${a=` sin cerrar no se relee
const DEFECTO_DEL_COMANDO = /\$\{([A-Za-z_][A-Za-z0-9_]*):?=((?:[^}$]|\$(?!\{)|\$\{[^{}]*\})*)\}/g;
// `printf -v H …` (el valor no se conoce) y `declare "H=x"` (la asignación entera entre comillas)
const PRINTF_V_DEL_COMANDO = /\bprintf\s+-v\s*([A-Za-z_][A-Za-z0-9_]*)/g;
const DECLARA_CITADA = /\b(?:export|declare|typeset|readonly|local)(?:\s+-[A-Za-z]+)*\s+(["'])([A-Za-z_][A-Za-z0-9_]*)=([^"']*)\1/g;
const READ_DEL_COMANDO = /\bread((?:\s+-[A-Za-z]+(?:\s+[^\s;&|<>-][^\s;&|<>]*)?)*)((?:\s+[A-Za-z_][A-Za-z0-9_]*)+)(?:\s*<<<\s*("[^"]*"|'[^']*'|[^\s;&|)]*))?/g;
// Lo que hace que el texto no diga qué valor ve un uso: una función, un bucle (también los de zsh), un condicional, una
// trampa, eval o source, una variable exportada o declarada. Se busca fuera de las comillas; la referencia indirecta
// `${!x}` se mira aparte, también entre comillas. Cada palabra cuenta sólo donde empieza un comando y seguida de un blanco
// o un separador: el host `local.example.com` no es un `local`, ni `--for` ni `set-x` son del shell
const PALABRA_DEL_SHELL = '(?:export|declare|typeset|local|readonly|eval|source|trap|alias|function|for|foreach|repeat|select|coproc|while|until|do|done|if|then|else|elif|fi|case|esac|set|read|printf)(?=[\\s;&|()]|$)';
// La palabra cuenta donde empieza un comando: al principio, tras ; & | o un renglón, y tras `(`, `{`, then, else, elif
// o do que no vengan pegados a otra cosa (`a={`, `a=do` no abren nada: cada uno sería otro arranque que relee la tira).
// Delante pueden ir asignaciones (`A=1 eval`) y `!`, cada una tomada entera y sin volver atrás (`(?=(…))\\1`). Tras un
// envoltorio (`sudo`, `env`, `nice`, `timeout`…) la palabra puede venir después de cualquier argumento suyo
// (`sudo -u root eval`, `nice -n -5 eval`, `xargs -I{} eval`): cuenta en cualquier lugar de ese comando. Frena de más en
// `sudo grep for x`, y eso está aceptado. Un envoltorio sólo lo toma la segunda parte, para que no se pisen
const ARRANQUE_DE_COMANDO = '(?:^|[;&|\\n]|(?<![^\\s;&|({])(?:[({]|(?:then|else|elif|do)(?=[ \\t])))';
const DELANTE_DE_LA_PALABRA = '(?:(?=([A-Za-z_][A-Za-z0-9_]*=[^\\s;&|(){}]*|!(?=[ \\t])))\\1[ \\t]+)*';
const TRAS_UN_ENVOLTORIO = '(?:sudo|env|exec|nohup|nice|xargs|stdbuf|timeout|time|command|builtin)(?:[ \\t]+(?:[^\\s;&|(){}]|\\{\\})+)*?[ \\t]+';
const USO_INCIERTO = new RegExp([
  `${ARRANQUE_DE_COMANDO}[ \\t]*${DELANTE_DE_LA_PALABRA}(?:${TRAS_UN_ENVOLTORIO})?${PALABRA_DEL_SHELL}`,
  // el nombre de una función entero: sin el arranque fijo, una tira `a-a-a-…` se volvía a recorrer desde cada guion
  '(?<![\\w-])[A-Za-z_][\\w-]*[ \\t]*\\([ \\t]*\\)', '(?:^|[;&|\\n(])[ \\t]*\\.\\s',
].join('|'));
// los juegos del comando entero cuestan una lectura entera cada uno; los de un tramo, la de ese tramo
// `sueltos`: pasado el tope, cada valor distinto de cada variable mirada, de a uno (sin sus combinaciones)
const MAX_FOTOS = { entero: 64, tramo: 1000, sueltos: 256 };
// los otros valores posibles que se prueban al armar una asignación con una variable dudosa (`S=$H` tras `a && H=x`)
const MAX_OTROS = 64;
const MAX_OTROS_DEL_COMANDO = 256;
const USO_EN_VALOR = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;

/**
 * Una marca por letra del texto: 1 si no es código del shell — entre comillas (simples, `$'…'` o dobles), en un
 * comentario, o en el cuerpo de un heredoc.
 */
function marcasDeComillas(s) {
  const dentro = new Uint8Array(s.length);
  const heredocs = [];   // los delimitadores que esperan su cuerpo, en orden, desde el próximo renglón
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\n' && heredocs.length) {
      let j = i + 1;
      while (heredocs.length && j < s.length) {
        const { fin, sinTabs } = heredocs.shift();
        for (;;) {
          const k = s.indexOf('\n', j);
          const renglon = s.slice(j, k < 0 ? s.length : k);
          const listo = (sinTabs ? renglon.replace(/^\t+/, '') : renglon) === fin;
          for (let x = j; x < (k < 0 ? s.length : k); x++) dentro[x] = 1;
          j = k < 0 ? s.length : k + 1;
          if (listo || k < 0) break;
        }
      }
      i = j - 1;
      continue;
    }
    if (c === '\\') { i++; continue; }
    if (c === '#' && (i === 0 || /[\s;&|(]/.test(s[i - 1]))) {
      while (i < s.length && s[i] !== '\n') dentro[i++] = 1;
      i--;
      continue;
    }
    if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<') {
      const h = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([^\s;&|<>()'"]+))/.exec(s.slice(i));
      // sólo si más adelante está su renglón de cierre: `$((1<<2))` es una cuenta, no un heredoc
      const fin = h && (h[2] ?? h[3] ?? h[4]);
      const cierre = fin && new RegExp(`\\n${h[1] === '-' ? '\\t*' : ''}${fin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\n|$)`).test(s.slice(i));
      if (cierre) { heredocs.push({ fin, sinTabs: h[1] === '-' }); i += h[0].length - 1; continue; }
    }
    const ansi = c === '$' && s[i + 1] === "'";
    if (c !== "'" && c !== '"' && !ansi) continue;
    const cierre = c === '"' ? '"' : "'";
    let j = ansi ? i + 2 : i + 1;
    while (j < s.length && s[j] !== cierre) { if ((ansi || c === '"') && s[j] === '\\') j++; j++; }
    for (let k = i + 1; k < Math.min(j, s.length); k++) dentro[k] = 1;
    i = j;
  }
  return dentro;
}

/**
 * Los juegos de variables con que se juzga el comando además del último valor de cada una (T-1086).
 * `variablesDelComando` guarda un valor por nombre, el último; pero `H=<prod>; sqlcmd -S "$H"; H=otro` corre contra
 * producción, porque el uso ve el valor vigente en ese punto. Mira las variables que el comando asigna con más de un
 * valor (o que `variablesDelComando` leyó distinto), y las que usa antes de asignarlas (ésas salen del entorno):
 *   · si el texto dice qué valor ve cada uso (una secuencia plana: sin subshells, llaves, tuberías ni procesos de fondo,
 *     y con las asignaciones sueltas), cada uso se juzga con el juego vigente justo antes de él, en su tramo; lo que el
 *     comando todavía no asignó queda sin valor;
 *   · si no (una función, un bucle, un condicional, `&&` antes de una asignación, una tubería, un subshell, una variable
 *     exportada o pasada a un programa, eval, una variable que el cliente lee del entorno), se juzga el comando entero
 *     con el juego vigente después de cada asignación: todo valor que tuvo alguna variable cuenta.
 * Devuelve `[{ vars, parte }]`, con `parte` el índice del tramo de `partes` al que se aplica o -1 si es el comando
 * entero; sólo los juegos que cambian algo. Si pasan de MAX_FOTOS, cada valor distinto de a uno con la marca
 * `desbordado`, o `null` si ésos también son demasiados: no se juzgan uno por uno. Lineal en el largo
 * del comando más los juegos por las variables que mira.
 */
function fotosDeVariables(cmd, vars, partes, expandir, SIN_RESOLVER) {
  const comillas = marcasDeComillas(cmd);
  const vigente = {};
  const pasos = [];
  const valores = new Map();
  // lo que una variable puede valer además del vigente: el de antes de un paso que puede no ocurrir (`a && H=x`, un
  // `for`, `${H:=x}`). Lo que se arma después con ella (`S=$H`) se calcula también con esos valores
  const otros = new Map();
  // las que pudieron quedar sin asignar: su primer paso puede no ocurrir (`H=x cmd`, `(H=x)`, `a && H=x`)
  const sinAsignarPosible = new Set();
  const anotar = (inicio, fin, nombre, valor, suelta) => {
    const antes = vigente[nombre];
    vigente[nombre] = valor === null ? SIN_RESOLVER : valor;
    if (suelta) { otros.delete(nombre); sinAsignarPosible.delete(nombre); }
    else if (antes === undefined) sinAsignarPosible.add(nombre);
    else if (antes !== vigente[nombre]) otros.set(nombre, (otros.get(nombre) || new Set()).add(antes));
    if (otros.has(nombre)) otros.get(nombre).delete(vigente[nombre]);
    if (!valores.has(nombre)) valores.set(nombre, new Set());
    valores.get(nombre).add(vigente[nombre]);
    pasos.push({ inicio, fin, nombre, valor: vigente[nombre], suelta });
  };
  // una asignación con su texto: el valor con lo vigente y, antes, como pasos no sueltos, los que sale con lo que cada
  // variable usada puede valer además (hasta MAX_OTROS; se cambia una variable por vez, sin copiar lo vigente)
  // pasado el presupuesto de todo el comando, lo armado con una variable dudosa vale «no se sabe», sin probar cada valor
  let presupuesto = MAX_OTROS_DEL_COMANDO;
  const asignar = (inicio, fin, nombre, texto, suelta) => {
    const valor = expandir(texto, vigente);
    const alternos = new Set();
    for (const [, n] of texto.matchAll(USO_EN_VALOR)) {
      const posibles = otros.get(n);
      if (!posibles || !posibles.size) continue;
      // pasado el tope de la asignación o el presupuesto del comando, lo que falta probar vale «no se sabe»
      if (presupuesto <= 0 || alternos.size + posibles.size > MAX_OTROS) { alternos.add(null); break; }
      for (const otro of posibles) {
        presupuesto--;
        const tenia = vigente[n];
        vigente[n] = otro;
        alternos.add(expandir(texto, vigente));
        if (tenia === undefined) delete vigente[n]; else vigente[n] = tenia;
      }
    }
    alternos.delete(valor);
    for (const a of alternos) anotar(inicio, fin, nombre, a, false);
    anotar(inicio, fin, nombre, valor, suelta);
    for (const a of alternos) if (a !== vigente[nombre]) otros.set(nombre, (otros.get(nombre) || new Set()).add(a === null ? SIN_RESOLVER : a));
  };
  // las asignaciones, los `for` y los `read`, en el orden del texto
  const hallados = [];
  for (const m of cmd.matchAll(ASIGNACION_DEL_COMANDO)) hallados.push({ tipo: 'asig', m, en: m.index + m[0].length - m[2].length - 1 - m[3].length });
  for (const m of cmd.matchAll(FOR_DEL_COMANDO)) hallados.push({ tipo: 'for', m, en: m.index });
  for (const m of cmd.matchAll(READ_DEL_COMANDO)) hallados.push({ tipo: 'read', m, en: m.index });
  for (const m of cmd.matchAll(PRINTF_V_DEL_COMANDO)) hallados.push({ tipo: 'printf', m, en: m.index });
  for (const m of cmd.matchAll(DECLARA_CITADA)) hallados.push({ tipo: 'citada', m, en: m.index });
  for (const m of cmd.matchAll(DEFECTO_DEL_COMANDO)) hallados.push({ tipo: 'defecto', m, en: m.index });
  hallados.sort((a, b) => a.en - b.en);
  for (const { tipo, m, en } of hallados) {
    // `echo "listo; H=x"`, un comentario o un heredoc no asignan nada; pero `eval "…; H=x"`, un heredoc que va a un
    // shell o un `#` que no es comentario sí. No se descartan: cuentan como un valor que puede o no tener, y vuelven
    // incierto el uso (se juzga con todos los valores)
    const dudosa = comillas[en] === 1;
    const fin = m.index + m[0].length;
    if (tipo === 'for') {
      for (const w of (m[2] ?? m[3]).trim().split(/\s+/).filter(Boolean)) asignar(en, fin, m[1], w, false);
      continue;
    }
    if (tipo === 'printf') { anotar(en, fin, m[1], null, false); continue; }
    if (tipo === 'defecto') {
      // `${H:=x}` no toca una H con valor, ni `${H=x}` una H asignada, salvo que antes pudiera haber quedado vacía o
      // sin asignar
      const v = vigente[m[1]];
      const conDosPuntos = m[0][m[1].length + 2] === ':';
      const tiene = (x) => (conDosPuntos ? typeof x === 'string' && x !== '' : x !== undefined) && x !== SIN_RESOLVER;
      if (tiene(v) && !sinAsignarPosible.has(m[1]) && [...(otros.get(m[1]) || [])].every(tiene)) continue;
      asignar(en, fin, m[1], m[2], false);
      continue;
    }
    if (tipo === 'citada') { asignar(en, fin, m[2], `'${m[3]}'`, false); continue; }
    if (tipo === 'read') {
      for (const n of m[2].trim().split(/\s+/)) {
        if (m[3] === undefined) anotar(en, fin, n, null, false); else asignar(en, fin, n, m[3], false);
      }
      continue;
    }
    // `H=x cmd` le pasa H a un programa; `a && H=x`, `a | H=x`, `H=x | b`, `(H=x)`, `{ H=x; }` y `H=x &` pueden no
    // cambiar el H de lo que sigue
    const resto = cmd.slice(fin, fin + 200);
    // tras un renglón, lo que cierra el renglón de antes: `a &&⏎H=x` sigue siendo condicional, y `a \\⏎H=x` es un argumento
    let atras = m.index - 1;
    while (atras >= 0 && /\s/.test(cmd[atras])) atras--;   // sin tope: cada tira de blancos se recorre una vez
    const trasRenglon = m[1] === '\n' && atras >= 0 && /[&|(\\]/.test(cmd[atras]);
    const suelta = !dudosa && !trasRenglon && (m[1] === '' || m[1] === ';' || m[1] === '\n') && cmd[m.index - 1] !== ';'
      && !/^[ \t]+[^\s;&|)]/.test(resto) && !/^[ \t]*(?:&(?!&)|\|(?!\|))/.test(resto);
    asignar(en, fin, m[2], m[3], suelta);
    // `A=1 H=x`: las pegadas también asignan
    let pos = fin;
    let p;
    while ((p = ASIGNACION_PEGADA.exec(cmd.slice(pos, pos + 4096)))) {
      asignar(pos, pos + p[0].length, p[1], p[2], false);
      pos += p[0].length;
    }
  }
  if (!pasos.length) return [];
  const primera = new Map();
  for (const p of pasos) if (!primera.has(p.nombre)) primera.set(p.nombre, p.inicio);
  const usos = [];
  for (const u of cmd.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) if (primera.has(u[1])) usos.push({ en: u.index, nombre: u[1] });
  // sólo las que llegan a algún lado: las que el comando usa (`$n`) o las que un cliente lee del entorno. Un `href=` o
  // un `className=` del cuerpo de un heredoc no llegan a ningún cliente. Con una referencia indirecta (`${!x}`, eval,
  // declare -n) no se sabe cuáles se usan: cuentan todas
  const usadas = new Set(usos.map((u) => u.nombre));
  const todas = /\$\{!|\beval\b|\b(?:declare|typeset|local)\s+-[A-Za-z]*n/.test(cmd);
  const llega = (n) => todas || usadas.has(n) || VARIABLES_SERVIDOR.includes(n);
  // también la que `variablesDelComando` leyó distinto (una asignación entre comillas que no asigna nada)
  const varios = new Set([...valores.keys()].filter((n) => llega(n) && (valores.get(n).size > 1 || (n in vars && vars[n] !== vigente[n]))));
  const antesDeAsignar = new Set(usos.filter((u) => u.en < primera.get(u.nombre)).map((u) => u.nombre));
  if (!varios.size && !antesDeAsignar.size) return [];

  // la barra de fin de renglón une los renglones (`\\⏎for` es un `for`, no un `_for`), pero sólo una barra de código
  // y sin pareja: `\\\\⏎` es una barra literal y un salto. La de un comentario o entre comillas no une nada: queda un
  // espacio en su lugar, para que la limpieza de comillas no la lea como escape del salto. Con un CR en el medio
  // (`\\␍⏎`) la barra escapa el CR y el salto sigue separando: no se toca
  const fuera = sinTextoEntreComillas(cmd.replace(/(\\+)(\n)/g, (m, barras, salto, en) => {
    if (barras.length % 2 === 0) return m;
    return comillas[en + barras.length - 1] ? `${barras.slice(1)} ${salto}` : `${barras.slice(1)} `;
  }));
  const plano = !/[(){}|&`]|\$\(/.test(fuera.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, '').replace(/\d*>&\d*-?|&>>?|\|\||&&/g, ' '));
  const incierto = !plano || USO_INCIERTO.test(fuera) || /\$\{!/.test(cmd) || [...varios].some((n) => VARIABLES_SERVIDOR.includes(n))
    || pasos.some((p) => !p.suelta && varios.has(p.nombre));
  // un uso antes de la asignación, dentro de una función o de un bucle, puede ver la de después: se deja como hoy
  const mirados = incierto ? [...varios] : [...new Set([...varios, ...antesDeAsignar])];
  if (!mirados.length) return [];
  // la clave de un juego: los valores de las variables miradas (el resto es el de `vars` en todos)
  const claveDe = (juego) => JSON.stringify(mirados.map((n) => (n in juego ? juego[n] : null)));
  const vistos = new Set([claveDe(vars)]);
  const out = [];
  let enteros = 0;
  const agregar = (estado, parte, sinValorLoNoAsignado) => {
    const juego = { ...vars };
    for (const n of mirados) {
      if (n in estado) juego[n] = estado[n];
      else if (sinValorLoNoAsignado) delete juego[n];
    }
    const clave = claveDe(juego);
    if (vistos.has(clave) || vistos.has(`${parte}|${clave}`)) return;
    vistos.add(parte < 0 ? clave : `${parte}|${clave}`);
    if (parte < 0) enteros++;
    out.push({ vars: juego, parte });
  };
  const miradoSet = new Set(mirados);
  const estado = {};
  // pasado el tope: cada valor distinto de cada variable mirada, de a uno, con el comando entero; marcado `desbordado`
  // para que el llamador frene si ya vio bases. Más que eso, `null`: no se juzga
  const desbordado = () => {
    // se cuentan antes de armarlos: cada uno copia `vars`
    let cuantos = 0;
    for (const n of mirados) cuantos += (valores.get(n) || new Set()).size;
    if (cuantos > MAX_FOTOS.sueltos) return null;
    const sueltos = [];
    for (const n of mirados) for (const v of valores.get(n) || []) sueltos.push({ vars: { ...vars, [n]: v }, parte: -1 });
    sueltos.desbordado = true;
    return sueltos;
  };
  if (incierto) {
    for (const p of pasos) {
      if (!miradoSet.has(p.nombre)) continue;
      estado[p.nombre] = p.valor;
      agregar(estado, -1, false);
      if (enteros > MAX_FOTOS.entero) return desbordado();
    }
    return out;
  }
  // el tramo de cada uso: los tramos de una secuencia plana están en orden en el texto
  const tramos = [];
  let cursor = 0;
  for (const p of partes) {
    const desde = cmd.indexOf(p.texto, cursor);
    if (desde < 0) { tramos.length = 0; break; }
    tramos.push([desde, desde + p.texto.length]);
    cursor = desde + p.texto.length;
  }
  let t = 0;
  let k = 0;
  for (const u of usos) {
    while (k < pasos.length && pasos[k].fin <= u.en) {
      if (miradoSet.has(pasos[k].nombre)) estado[pasos[k].nombre] = pasos[k].valor;
      k++;
    }
    if (!miradoSet.has(u.nombre)) continue;
    let parte = -1;
    if (tramos.length === partes.length) {
      while (t < tramos.length && tramos[t][1] <= u.en) t++;
      if (t < tramos.length && u.en >= tramos[t][0]) parte = t;
    }
    agregar(estado, parte, true);
    if (enteros > MAX_FOTOS.entero || out.length - enteros > MAX_FOTOS.tramo) return desbordado();
  }
  return out;
}

// El programa que es sólo una variable (`$SQLCMD -S …`, `"${SQLCMD}" -S …`), o null (T-1845):
//  - con su valor a la vista y ese valor un cliente de base: ese cliente, juzgado como si estuviera escrito (sin servidor
//    frena; con uno, se juzga ese);
//  - sin valor a la vista: puede ser cualquier cliente. Sus banderas se leen como las de todos, y frena sólo un servidor
//    declarado de producción: una bandera de un cliente (`-h`, `-S`) es también la de muchos otros programas.
// Antes no se leía como cliente: `$SQLCMD -S <producción>` pasaba.
// Un valor que el lector no pudo leer (`S=$HOME/bin/sqlcmd`, `S=$(command -v sqlcmd)`) o una asignación que la lectura no
// alcanzó (`then S=…`): si lo que el texto le asigna nombra un cliente, es ese cliente, juzgado entero.
const PROGRAMA_EN_VARIABLE = /^\$\{?([A-Za-z_]\w{0,63})\}?$/;
function clienteDeVariable(w, vars, texto = '') {
  const m = PROGRAMA_EN_VARIABLE.exec(sinComillas(String(w === undefined ? '' : w)));
  if (!m) return null;
  const { SIN_RESOLVER } = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const conValor = !!vars && Object.prototype.hasOwnProperty.call(vars, m[1]) && vars[m[1]] !== SIN_RESOLVER;
  if (conValor) {
    const palabras = String(vars[m[1]]).trim().split(/\s+/);
    const n = nombreDeClienteEn(palabras[0] || '');
    if (n && CLIENTES[n]) return { clientes: [n], soloProduccion: false, nombre: m[1], palabras };
    // el valor entero como una sola palabra: la ruta con espacios (`"/c/Program Files/…/SQLCMD.EXE"`), que `"$S"` corre
    // entera. Sin comillas el shell la partiría y no correría el cliente: frenar igual es el lado seguro (T-1888)
    const entero = nombreDeClienteEn(String(vars[m[1]]).trim());
    if (entero && CLIENTES[entero]) return { clientes: [entero], soloProduccion: false, nombre: m[1], palabras: [String(vars[m[1]]).trim()] };
  }
  const asignados = clientesAsignados(texto, m[1]);
  if (asignados.length) return { clientes: [...asignados], soloProduccion: false, nombre: m[1], palabras: asignados.palabras };
  if (conValor) return null;
  return { clientes: Object.keys(FORMAS_DE_SERVIDOR), soloProduccion: true, nombre: m[1] };
}
// Los clientes que nombran los valores que el texto le asigna a una variable (`S=/opt/…/sqlcmd`, `export S="…"`,
// `S=${X:-/opt/…/sqlcmd}`, `S=$(which sqlcmd)`), en cualquier parte del texto
function clientesAsignados(texto, nombre) {
  const out = new Set();
  const t = String(texto || '');
  if (!t.includes(`${nombre}=`)) return [];
  const re = new RegExp(`(?:^|[\\s;&|({])(?:(?:export|declare|typeset|readonly|local)(?:\\s+-[A-Za-z]+)*\\s+)?${nombre}=("[^"]*"|'[^']*'|\\$\\([^)]*\\)|[^\\s;&|)]*)`, 'g');
  let m;
  // las palabras del valor, si el texto le asigna uno solo y empieza con el cliente (`SQL="<cliente> -S h -P $CLAVE"`):
  // con un pedazo sin leer, el lector no da el valor, y el servidor que trae se juzga igual por estas palabras
  const valores = [];
  for (let n = 0; n < 64 && (m = re.exec(t)); n++) {
    // sin comillas, sin `$(`…`)` y sin el `${X:-`…`}` del valor por defecto: las palabras del valor
    const v = sinComillas(m[1]).replace(/^\$\(|\)$/g, '').replace(/^\$\{[A-Za-z_]\w*:?[-=]/, '').replace(/\}$/, '');
    const palabras = v.trim().split(/\s+/).filter(Boolean);
    // el programa: la primera palabra, o lo que busca `command -v`, `which` o `type -p` (la última). Un pedazo de la ruta
    // no cuenta: /opt/mssql/ es la carpeta de SQL Server en Linux, no el cliente
    const buscador = /^(?:command|which|type|whereis)$/.test(basename(palabras[0] || ''));
    const programa = buscador ? palabras[palabras.length - 1] : palabras[0];
    const c = programa ? nombreDeClienteEn(programa) : null;
    if (c && FORMAS_DE_SERVIDOR[c]) out.add(c);
    // entre comillas, el valor entero puede ser una sola ruta con espacios (`S="/c/Program Files/…/SQLCMD.EXE"`) (T-1888)
    const entero = !c && !buscador && /^["']/.test(m[1]) && palabras.length > 1 ? nombreDeClienteEn(v.trim()) : null;
    if (entero && FORMAS_DE_SERVIDOR[entero]) { out.add(entero); valores.push([v.trim()]); continue; }
    valores.push(!buscador && /^["']/.test(m[1]) ? palabras : null);
  }
  const lista = [...out];
  if (valores.length === 1 && valores[0] && valores[0].length > 1 && lista.length) lista.palabras = valores[0];
  return lista;
}
// Las variables que en todo el texto se usan sólo como el programa de un tramo y que se leen como un cliente (con su
// valor o con lo que el texto les asigna): su asignación no corre nada, y el uso ya se juzga entero. Una variable con
// otro uso (`bash -c "$S …"`, un argumento) no entra: su asignación sigue contando como el cliente sin servidor
function variablesJuzgadas(partes, tokens, PREFIJOS, vars, texto) {
  // con `eval`, una indirección (`${!P}`, `${(P)P}`) o `$$`-armado, el nombre de la variable puede usarse sin escribirse:
  // ningún uso se puede contar entero y ninguna asignación se calla
  if (/\beval\b|\$\{[!(]|\$\{?\$/.test(String(texto))) return new Set();
  const usos = new Map();
  for (const { texto: p } of partes) {
    const t = tokensDeSegmento(p, tokens, PREFIJOS);
    if (!t.length) continue;
    const d = clienteDeVariable(t[t.length - sinEnvoltorios(t).length], vars, texto);
    if (d && !d.soloProduccion) usos.set(d.nombre, (usos.get(d.nombre) || 0) + 1);
  }
  const out = new Set();
  for (const [nombre, n] of usos) {
    const apariciones = (String(texto).match(new RegExp(`\\$(?:\\{(?:\\([^)]{0,16}\\))?[#!=~^+]*|[=~^]*)${nombre}(?!\\w)`, 'g')) || []).length;
    if (apariciones === n) out.add(nombre);
  }
  return out;
}

function servidoresNombrados(partes, tokens, PREFIJOS, vars, expandir, crudo = '', posix = false, textoEntero = '', esCodigo = false) {
  const out = [];
  const { normalizar, esLocal } = require(require('path').join(__dirname, '..', 'production', 'production-index.js'));
  // `nuncaArchivo`: el valor sale de un lugar que sólo nombra un servidor (la bandera de servidor de un cliente, la
  // variable SQLCMDSERVER o la clave Server de una cadena de conexión), así que nunca es un archivo: con una barra es un
  // servidor con su instancia, y lo que no se lee como servidor es desconocido. Así `acme\-sql.xyz` («una carpeta, un
  // punto y un final de red que el freno no conoce») se juzga como servidor y no como archivo. La clave Data Source, que sí puede
  // nombrar un archivo, sigue con la regla de los archivos
  const agregar = (crudo, via, nuncaArchivo = false) => {
    if (crudo === undefined || crudo === null || crudo === '') return;
    const texto = String(crudo);
    if (NO_LITERAL.test(texto)) {
      const resuelto = expandir(texto, vars);        // puede resolverse si el propio comando la define
      if (resuelto === null || NO_LITERAL.test(resuelto)) { out.push({ host: null, crudo: texto, via }); return; }
      // el valor resuelto se juzga como si estuviera escrito: servidor con instancia, tubería, archivo o desconocido
      if (nuncaArchivo) { agregar(resuelto, via, true); return; }
      const h0 = normalizar(resuelto);
      if (h0 && !esLocal(h0)) out.push({ host: h0, crudo: texto, via, valor: resuelto });
      else out.push({ host: h0 || null, crudo: texto, via, benigno: true });
      return;
    }
    // 🔴 «Lo miré y no es un servidor» se anota igual (benigno): si no, el comando quedaba como
    // «no pude analizar nada» y la red de seguridad de abajo frenaba un `dotnet ef --connection
    // "Data Source=app.db"` o un `sqlcmd -S localhost` (revisores, 2026-09-15).
    // El `servidor\instancia` (`-S host\SQLEXPRESS`, `Server=host\SQLEXPRESS`, `SQLCMDSERVER=host\SQLEXPRESS`) no es una
    // ruta: la barra separa el servidor de su instancia, y se juzga el servidor. Antes toda barra «parecía un archivo» y
    // se descartaba: `-S <producción>\inst` pasaba, y también `-S acme\-sql…` sin comillas, que el shell vuelve
    // `acme-sql…`. La barra doble (`host\\inst` sin comillas, que el shell deja en una) cuenta como una. Siguen siendo
    // archivo una ruta de Windows (`C:\app.db`) y un archivo de base cuya carpeta no es un nombre de servidor con puntos
    // (`data\app.db`, `|DataDirectory|\app.mdf`): una instancia que se llama `inst.db` detrás de un servidor no lo es. Lo
    // de delante de la barra, si es local (`.`, `(local)`, `localhost`), no se juzga, como siempre. Sólo donde la barra
    // separa una instancia: en `az` es un escape del shell, y el freno ya lee esos comandos también sin barras
    // La tubería con nombre (`np:\\<servidor>\pipe\sql\query`, o sin el prefijo `\\<servidor>\pipe\…`) llega al
    // servidor que nombra: se juzga ese servidor, aunque sus varias barras parezcan un archivo y lleven hacia
    // producción. La local (`np:\\.\pipe\…`, la de LocalDB) no se juzga, como siempre
    const pipeServer = namedPipeServer(texto);
    if (pipeServer !== null) {
      if (/[*?[\]{}]/.test(pipeServer)) { out.push({ host: null, crudo: texto, via }); return; }
      const hp = pipeServer === '.' ? '.' : normalizar(pipeServer);   // normalizar le quita el punto final al `.`
      if (!hp) { out.push({ host: null, crudo: texto, via }); return; }
      if (esLocal(hp)) { out.push({ host: hp, crudo: texto, via, benigno: true }); return; }
      out.push({ host: hp, crudo: texto, via });
      return;
    }
    const oneSlash = texto.replace(/\\\\/g, '\\');
    const beforeSlash = oneSlash.split('\\')[0];
    // un archivo: delante de la barra no hay un servidor con puntos, y detrás hay un nombre de archivo (una extensión de
    // base, un solo punto que no cierra un dominio, o un espacio: `data\app.Development.db`, `data\app.parquet`,
    // `data\my app.db`, `|DataDirectory|\app.mdf`). Una instancia de SQL Server no lleva ni puntos ni espacios, y lo
    // demás con puntos es un dominio (`acme\-sql…` sin comillas, con el resto del dominio detrás, que el shell vuelve
    // `acme-sql…`). La cadena de conexión con espacio llega entera (se lee hasta el `;`). Con puntos delante de la barra
    // vale lo mismo, salvo que lo de delante termine en un final de red: `MyApp.Data\app.db` y `.config\app.parquet` son
    // archivos; `acme-sql.database.windows.net\inst.db` es un servidor con instancia
    const afterSlash = oneSlash.slice(oneSlash.indexOf('\\') + 1);
    const dots = (afterSlash.match(/\./g) || []).length;
    // con un puerto detrás (`x.kv,1433`) es un servidor, no un archivo
    const fileName = !/,\d+$/.test(afterSlash) && (/\s/.test(afterSlash) || EXT_DE_ARCHIVO.test(afterSlash))
      || (dots >= 1 && !FIN_DE_DOMINIO.test(afterSlash)
        && (dots === 1 || EXT_DE_BASE_ADENTRO.test(afterSlash) || /\.\d+$/.test(afterSlash)) && !/,\d+$/.test(afterSlash));
    const baseFile = !nuncaArchivo && fileName && !FIN_DE_SERVIDOR.test(beforeSlash);
    const withInstance = (via === 'cliente' || via === 'cadena' || via === 'variable-de-entorno')
      && /^[^\\/]+\\[^\\/]*$/.test(oneSlash) && !/^[a-z]:\\/i.test(oneSlash) && !baseFile;
    if (withInstance) {
      const server = oneSlash.split('\\')[0].trim().replace(/^(?:tcp|np|lpc|admin):/i, '').toLowerCase();
      if (server === '.' || esLocal(server)) { out.push({ host: server, crudo: texto, via, benigno: true }); return; }
    }
    if (!withInstance && !nuncaArchivo && PARECE_ARCHIVO.test(texto)) { out.push({ host: null, crudo: texto, via, benigno: true }); return; }
    // Comodines y llaves del shell (`{acme-sql,}`, `acme-s*`) y prefijos de protocolo del
    // cliente (`admin:host`, `np:\\host`, `tcp:host`) se resuelven DESPUÉS del freno: no es un literal.
    if (/[*?[\]{}]/.test(texto)) { out.push({ host: null, crudo: texto, via }); return; }
    const sinProto = texto.replace(/^(?:tcp|np|lpc|admin):/i, '');
    const h = normalizar(sinProto);
    // 🔴 Antes: `if (!h) return` — un servidor que no se podía leer como nombre de host se DESCARTABA
    // en silencio y el comando pasaba (`-S admin:<prod>`, `usql azuresql://<prod>`, revisores).
    // Ahora es desconocido, y lo desconocido se trata como producción.
    if (!h) { out.push({ host: null, crudo: texto, via }); return; }
    if (esLocal(h)) { out.push({ host: h, crudo: texto, via, benigno: true }); return; }   // localhost y compañía no se juzgan (AC 8)
    out.push({ host: h, crudo: texto, via, valor: texto });
  };

  const textoTodo = textoEntero || crudo || partes.map((p) => p.texto).join('\n');
  const juzgadas = variablesJuzgadas(partes, tokens, PREFIJOS, vars, textoTodo);
  for (const [iParte, { texto, sep }] of partes.entries()) {
    const sinPrefijo = texto.replace(PREFIJOS, '');
    const t = tokensDeSegmento(texto, tokens, PREFIJOS);
    if (!t.length) continue;
    const prog = basename(t[0]);

    // 1. clientes de base, en cualquier posición del segmento (sudo/nice/env por delante, etc.)
    // el nombre del cliente también con `.exe` (`sqlcmd.exe`, en Windows o en WSL), que corre el mismo cliente
    // y con la ruta de Windows, de barras invertidas (`"C:\…\SQLCMD.EXE"`), que corre igual desde PowerShell o cmd
    const nombreDeCliente = (w) => nombreDeClienteEn(w);
    // el nombre partido en llaves (`sq{l,l}cmd`) se busca con las llaves abiertas, como lo corre el shell (T-1097)
    let { palabras: tc, dudosos, exactos } = llavesAbiertas(t);
    // el programa, detrás de los envoltorios (`gtimeout 30 $S …`), puede ser una variable
    const posPrograma = tc.length - sinEnvoltorios(tc).length;
    const deVariable = clienteDeVariable(tc[posPrograma], vars, textoTodo);
    // la variable trae el comando entero (`SQL="<cliente> -S localhost,1433"; $SQL -Q x`): sus palabras van en su lugar,
    // como las parte el shell, y el servidor que trae se juzga como si estuviera escrito
    if (deVariable && deVariable.palabras && deVariable.palabras.length > 1 && !dudosos.size) {
      tc = [...tc.slice(0, posPrograma), ...deVariable.palabras, ...tc.slice(posPrograma + 1)];
    }
    // una asignación (`SQLCMD=/opt/…/sqlcmd`) guarda el nombre y no corre nada: leída como el cliente sin servidor,
    // frenaba el comando que después lo usa con el servidor escrito (T-1845). Deja de contar sólo si cada uso de la
    // variable es el programa de un tramo y se juzga entero
    const asignaJuzgada = (w) => { const a = /^([A-Za-z_]\w*)(?:\[[^\]]*\])?\+?=/.exec(String(w)); return !!a && juzgadas.has(a[1]); };
    const clientes = tc.map((w, k) => ((CLIENTES[nombreDeCliente(w)] && !asignaJuzgada(w)) || dudosos.has(k)
      || (k === posPrograma && deVariable) ? k : -1)).filter((k) => k >= 0);
    for (const i of clientes) for (const cliente of dudosos.get(i) || (i === posPrograma && deVariable ? deVariable.clientes : [nombreDeCliente(tc[i])])) {
      const t = tc;
      const antesNombrados = out.length;
      const delaVariable = i === posPrograma && !!deVariable;
      const soloProduccion = delaVariable && deVariable.soloProduccion;
      // cuántas veces ve el lector esta bandera (sola o pegada a su valor): el texto crudo tiene que ver las mismas
      const vecesDeLaBandera = (x) => t.filter((w) => w === x || (String(w).startsWith(x) && String(w).length > x.length)).length;
      const desescapado = (v, bandera) => (posix ? comoLoDejaElShell(texto, v, bandera, vecesDeLaBandera(bandera)) : v);
      for (let j = i + 1; j < t.length; j++) {
        let bandera = banderaDeServidor(cliente, t[j]);
        // `/S…` pegado detrás de una opción que lleva un archivo es ese archivo, en la raíz (`-i /Seed.sql`)
        if (bandera && bandera.barra && (OPCIONES_CON_ARCHIVO[cliente] || []).includes(String(t[j - 1]))) bandera = null;
        if (bandera && bandera.sola) {
          // el valor es la palabra que sigue, sin las redirecciones que el shell saca antes de llamar al cliente
          // (`-S 2>/dev/null <servidor>` le entrega `-S <servidor>`)
          const k = trasLasRedirecciones(t, j + 1);
          const valor = t[k] === undefined ? undefined : String(t[k]).split(/[<>]/)[0];
          if (valor) agregar(desescapado(crudoDe(texto, valor), t[j]), 'cliente', true);
          // sin valor a la vista: lo da una sustitución (`-S $(cat h)`, que el lector corta en otro tramo) u otra cosa
          else out.push({ host: null, crudo: t[k] === undefined ? `${t[j]} sin valor a la vista` : String(t[k]), via: 'cliente' });
        } else if (bandera) {
          // pegado a la bandera, una redirección también corta el valor (`-S<servidor>>/dev/null`)
          const valor = bandera.valor.split(/[<>]/)[0];
          if (valor) agregar(desescapado(crudoDe(texto, valor), bandera.prefijo), 'cliente', true);
          else out.push({ host: null, crudo: t[j], via: 'cliente' });
        }
        const url = URL_SQL.exec(t[j]);
        if (url) agregar(url[1], 'url');
      }
      // 2. el servidor por variable de entorno, cuando no vino ninguna bandera
      const antesDelEntorno = out.length;
      for (const v of VARIABLES_SERVIDOR) {
        // PGHOST puede nombrar la carpeta de un socket: sólo SQLCMDSERVER es siempre un servidor
        const soloServidor = v === 'SQLCMDSERVER';
        if (v in vars) agregar(vars[v], 'variable-de-entorno', soloServidor);
        const asignado = new RegExp(`(?:^|[;&\\s])(?:export\\s+)?${v}=("[^"]*"|'[^']*'|[^\\s;&|)]+)`).exec(texto);
        if (asignado) agregar(sinComillas(asignado[1]), 'variable-de-entorno', soloServidor);
      }
      // 2b. 🔴 Un cliente que CONSULTA y no nombró servidor por ningún lado (ni bandera, ni cadena de
      // conexión, ni variable de este comando) lo toma del entorno de la sesión o del servidor local:
      // no se puede saber cuál, así que es desconocido y se frena. Se evalúa DESPUÉS del entorno para
      // no pisar el caso en que sí se nombra (revisores, 2026-09-15).
      // 🔴 En POSICIÓN DE PROGRAMA (el cliente es lo que se ejecuta, no una palabra suelta): así
      // `command -v sqlcmd mssql-cli bcp` —preguntar si están instalados— no se frena, y medido
      // sobre 4.000 comandos reales ése aparece de verdad (2026-09-15).
      // Una palabra con llaves que no se pudo abrir del todo (`dudosos`) no se frena por esto, porque puede no ser un
      // cliente; sí, si una de sus alternativas es el nombre exacto de un cliente (`exactos`).
      if (soloProduccion) {
        for (let k = antesNombrados; k < out.length; k++) {
          if (out[k].host === null) out[k].benigno = true;
          else out[k].soloSiProduccion = true;
        }
      } else if ((i === 0 || delaVariable) && (!dudosos.has(i) || exactos.has(i)) && out.length === antesDelEntorno && antesNombrados === out.length) {
        const nombre = delaVariable ? cliente : basename(t[i]).toLowerCase();
        out.push({ host: null, crudo: `${nombre} sin servidor explícito`, via: 'sin-servidor' });
      }
    }

    if (prog === 'az' || t.some(esAz)) {
      // A56: az recibe las palabras como las deja el shell, sin las barras de escape de una palabra sin comillas
      // (`acme\-sql` llega como `acme-sql`, `-\n` como `-n`, `s\ql` como `sql`), y el freno las comparaba tal cual: un
      // nombre con barra pasaba por archivo y una bandera con barra no se reconocía. Si el tramo trae barras, se lee
      // dos veces: tal cual y sin ellas. Sólo en az: en sqlcmd la barra separa la instancia del servidor (`host\INST`)
      const sinBarras = (w) => String(w).replace(/\\(.)/g, '$1');
      const lecturas = [t];
      if (t.some((w) => String(w).includes('\\'))) lecturas.push(t.map(sinBarras));
      // az reemplaza por el contenido de un archivo toda palabra que empieza con @ (también el valor de una bandera con
      // `=`): lo que ahí dice no se ve. En `az sql` y `az resource` es un servidor desconocido, salvo en el valor de una
      // bandera que nunca nombra un servidor (las de az, sin sus dos guiones)
      const ARROBA_SIN_SERVIDOR = new Set([...['parameters', 'body', 'settings', 'scripts', 'password', 'admin-password',
        'tags', 'storage-key', 'properties', 'template-file'].map((b) => `--${b}`), '-p']);
      for (const t of lecturas) {
        // también si el subcomando mismo sale de un archivo (`az @sql.txt server delete …`)
        const iDelAz = t.findIndex(esAz);
        const enSqlOResource = t.some((x) => x === 'sql' || String(x).toLowerCase() === 'resource')
          || (iDelAz >= 0 && String(t[iDelAz + 1] || '').startsWith('@'));
        if (enSqlOResource) {
          for (let i = 1; i < t.length; i++) {
            const w = String(t[i]);
            const conIgual = /^(-[^=]*)=(@.*)$/.exec(w);
            if (w.startsWith('@') && !ARROBA_SIN_SERVIDOR.has(String(t[i - 1]))) out.push({ host: null, crudo: w, via: 'az' });
            else if (conIgual && !ARROBA_SIN_SERVIDOR.has(conIgual[1])) out.push({ host: null, crudo: w, via: 'az' });
          }
        }
        // el subcomando de `az sql`, hasta la primera bandera: `az sql server firewall-rule create -s …` → server, firewall-rule, create
        const iSql = t.findIndex((x, k) => x === 'sql' && k > 0 && esAz(t[k - 1]));
        const ruta = [];
        for (let k = iSql + 1; iSql >= 0 && k < t.length && !t[k].startsWith('-'); k++) ruta.push(t[k]);
        // `-s` es el servidor en `az sql db|dw|elastic-pool …` y en los grupos de `az sql server` (firewall-rule, ad-admin…),
        // pero `az sql server <verbo>` no lo tiene: ahí el servidor es `-n`, y lo que sigue a `-s` (en la práctica, el id
        // de una suscripción) leído como servidor frenaba una consulta de configuración
        const sinFlagS = ruta.length === 2 && ruta[0] === 'server';
        // La ruta otra vez, sin las redirecciones (el shell las saca antes de llamar a az: `az sql server show 2>/dev/null
        // -n …`). Si queda una palabra que el shell cambia (`$@`, `*(N)`, `{,}`) o una vacía, la ruta es dudosa
        const rutaLimpia = [];
        let rutaDudosa = false;
        for (let k = iSql + 1; iSql >= 0 && k < t.length && !t[k].startsWith('-'); k++) {
          if (/^\d*(?:[<>]|&>)/.test(t[k])) { if (/^\d*(?:[<>]{1,2}|&>{1,2}|<<<)$/.test(t[k])) k++; continue; }
          if (!t[k] || /[$*?{}()`[\]]/.test(t[k])) rutaDudosa = true;
          rutaLimpia.push(t[k]);
        }
        // El servidor también en las formas que az acepta y el freno no leía: el valor pegado (`-sX`, `-s=X`), las banderas
        // abreviadas (el lector de argumentos de az acepta un prefijo que no sea ambiguo: de server, desde «se»; de
        // original-server, desde «original-se») y el servidor de origen de un alias de DNS (`--original-server`)
        const enSql = t.includes('sql');
        const esBanderaServidor = (w) => {
          const b = String(w);
          if (b === '--server') return true;
          if (!enSql) return false;
          return (b.length >= 4 && '--server'.startsWith(b)) || (b.length >= 13 && '--original-server'.startsWith(b));
        };
        const pegadoServidor = (w) => {
          const m = /^(--[A-Za-z-]+)[=:](.+)$/.exec(String(w));
          if (m && esBanderaServidor(m[1])) return m[2];
          const c = /^-s=?(.+)$/.exec(String(w));
          return c && enSql && !sinFlagS ? c[1] : null;
        };
        // `-n` es el nombre de la regla o del alias, no el servidor, SÓLO en estos subgrupos (donde az usa `--server` para
        // el servidor) y SÓLO si el freno lee el comando ENTERO (A53, dos vueltas de Fable). En cualquier otro caso `-n` se
        // lee como servidor, como siempre: en `audit-policy`, `ad-only-auth` o `advanced-threat-protection-setting` el
        // servidor ES `-n`; sin `--server` az puede tomarlo de sus valores por defecto; y un `--server` de prueba puede
        // ser un señuelo si producción entra por una forma que el freno no ve (una abreviatura, otro `az` en el mismo
        // tramo, una redirección). Leerlo de más frenaba al dueño una regla de firewall sobre un servidor de prueba
        const SUBGRUPOS_CON_NOMBRE_PROPIO = new Set(['firewall-rule', 'ipv6-firewall-rule', 'outbound-firewall-rule', 'vnet-rule', 'dns-alias']);
        // las banderas de az de esos subgrupos y las globales de salida, escritas enteras: otra (una abreviatura, `--ids`)
        // no se lee y el comando cuenta como no legible. Son nombres de az, no del arnés: van sin sus dos guiones
        const BANDERAS_DE_REGLA = new Set([...['server', 'name', 'resource-group', 'start-ip-address', 'end-ip-address',
          'start-ipv6-address', 'end-ipv6-address', 'subnet', 'vnet-name', 'ignore-missing-endpoint', 'original-server', 'output',
          'query', 'only-show-errors', 'yes', 'subscription', 'no-wait'].map((b) => `--${b}`), '-s', '-n', '-g', '-i', '-o', '-y']);
        const REDIRECCION_COMUN = /^(?:[0-9]?>>?|&>)$/;
        const REDIRECCION_PEGADA = /^(?:[0-9]?>>?|&>)[^-&|!<>][^&|<>]*$/;
        // Dos valores que traen lo que el freno no lee y aun así son legibles, porque van entre comillas y el shell no
        // los parte en más palabras: el `--query` (las llaves y corchetes de JMESPath), sin `$`, comillas invertidas ni
        // barras; y una IP que es UNA variable entre comillas dobles (`"$IP"`). Sin comillas, `{a,--server=x}` o `$IP`
        // el shell los parte y podrían colar un servidor: siguen ilegibles
        // (las banderas, nombres de az, van sin sus dos guiones, como en BANDERAS_DE_REGLA)
        const QUOTED_VALUES = [
          { flags: ['query'], raw: /^(?:'[^'$`\\]*'|"[^"$`\\]*")$/ },
          { flags: ['start-ip-address', 'end-ip-address', 'start-ipv6-address', 'end-ipv6-address'],
            raw: /^"\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})"$/ },
        ];
        // el texto del tramo sin esos valores (para mirar lo demás) y cada uno, como «bandera NUL valor sin comillas»
        const quotedAllowed = new Set();
        const textWithoutQuoted = String(texto).replace(/(^|\s)(--[a-z0-9-]+)(\s+|=)('[^']*'|"[^"]*")(?=\s|$)/g, (whole, before, flag, gap, value) => {
          const rule = QUOTED_VALUES.find((v) => v.flags.includes(flag.slice(2)));
          if (!rule || !rule.raw.test(value)) return whole;
          quotedAllowed.add(`${flag}\u0000${value.slice(1, -1)}`);
          return `${before}${flag}${gap}X`;
        });
        // El `--server` en UNA variable (`$X`, `${X}`, entre comillas dobles o sin comillas) que el mismo comando define con
        // un nombre simple (`X=acme-sql-staging; az …`) se lee como ese nombre: el comando sigue siendo legible y `-n` es
        // el nombre de la regla. Vale sólo si lo de antes del az son asignaciones simples de ESA variable que corren en
        // este mismo shell, unidas con `;` o `&&`, sin paréntesis, llaves, `$`, comillas invertidas, tuberías ni
        // redirecciones, y sólo en el comando tal cual se escribió (no en lo que corre un `eval` o un `bash -c`): una
        // asignación después del az, en un subshell, como prefijo del az (`X=a az …`: el shell expande `$X` antes), o
        // cambiada por `unset`, `read`, `source` o una función deja que az use la del entorno, y ahí el comando es ilegible
        const NOMBRE_SIMPLE = /^[A-Za-z0-9][A-Za-z0-9-]*(?:\.database\.windows\.net)?$/;
        // El nombre de la variable: en mayúsculas (las especiales de zsh van en minúsculas: `status`, `path`, `argv`…) y no
        // una especial de bash o de zsh, que cambian solas, no se dejan asignar o cambian otra cosa al asignarlas
        // (`IFS`, `RANDOM`, `SECONDS`, `LINENO`, `UID`, `GROUPS`…), o las de zsh que no devuelven lo asignado o que el
        // shell cambia solo (`KEYBOARD_HACK` guarda un carácter, `TRY_BLOCK_*` son enteras, `REPLY`, `MATCH`; T-915): su
        // valor escrito no es el que recibe az
        const NOMBRE_DE_VARIABLE = /^[A-Z][A-Z0-9_]*$/;
        const ESPECIALES = /^(?:IFS|RANDOM|SRANDOM|SECONDS|LINENO|UID|EUID|GID|EGID|PPID|BASHPID|EPOCHSECONDS|EPOCHREALTIME|HISTCMD|OPTIND|OPTARG|OPTERR|PWD|OLDPWD|SHLVL|GROUPS|SHELLOPTS|BASHOPTS|FUNCNAME|DIRSTACK|PIPESTATUS|ARGC|ERRNO|TTY|TTYIDLE|USERNAME|HOST|PATH|CDPATH|FPATH|MAILPATH|MANPATH|PROMPT[0-9]?|PS[0-9]|BASH|BASH_[A-Z0-9_]*|ZSH_[A-Z0-9_]*|COMP_[A-Z0-9_]*|READLINE_[A-Z0-9_]*|HIST[A-Z0-9_]*|LINES|COLUMNS|SAVEHIST|KEYTIMEOUT|LISTMAX|FUNCNEST|MAILCHECK|PERIOD|TMOUT|REPORTTIME|REPORTMEMORY|DIRSTACKSIZE|BAUD|LOGCHECK|WATCH|ZLE_[A-Z0-9_]*|POSTEDIT|PROMPT_EOL_MARK|SPROMPT|RPROMPT[0-9]?|RPS[0-9]|TERM|TERMINFO|LANG|LC_[A-Z_]*|NULLCMD|READNULLCMD|SHELL|KEYBOARD_HACK|TRY_BLOCK_ERROR|TRY_BLOCK_INTERRUPT|ARGV0|CPUTYPE|MACHTYPE|OSTYPE|VENDOR|MATCH|MBEGIN|MEND|REPLY)$/;
        const asignadaAntes = (nombre) => {
          if (iParte === 0 || !crudo || !NOMBRE_DE_VARIABLE.test(nombre) || ESPECIALES.test(nombre)) return null;
          const k = String(crudo).indexOf(texto);
          const antes = k > 0 ? String(crudo).slice(0, k) : null;
          // sólo letras, números, `_=.-`, espacio, tab, salto de línea, `;` y `&`: un retorno de carro, un espacio duro u otro
          // blanco que el shell no toma como blanco pega dos asignaciones en una palabra y la segunda no corre
          if (antes === null || /[^A-Za-z0-9_=.\- \t\n;&]/.test(antes)) return null;
          let valor = null;
          for (let q = 0; q < iParte; q++) {
            if (!(partes[q].sep === ';' || partes[q].sep === '&&')) return null;
            const a = /^[ \t\n]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)=([A-Za-z0-9][A-Za-z0-9.-]*)[ \t\n]*$/.exec(partes[q].texto);
            // sólo la misma variable: otra asignación puede fallar (una de sólo lectura) y cortar el `&&`, o cambiar cómo
            // el shell parte `$X` (`IFS=Q; X=acme-sqlQ` le da a az `acme-sql`)
            if (!a || a[1] !== nombre) return null;
            valor = a[2];
          }
          return valor;
        };
        const serverVars = new Map();
        for (let i = 1; i < t.length; i++) {
          const w = String(t[i]);
          const pegada = /^(--server|-s)=(.+)$/.exec(w);
          const valor = pegada ? pegada[2] : ((w === '--server' || w === '-s') ? String(t[i + 1] || '') : null);
          const ref = valor === null ? null : /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})$/.exec(valor);
          if (!ref) continue;
          if (String(texto).includes(`'${valor}'`)) continue;
          const resuelto = asignadaAntes(ref[1] || ref[2]);
          if (resuelto !== null && NOMBRE_SIMPLE.test(String(resuelto))) serverVars.set(valor, String(resuelto));
        }
        const textForCheck = [...serverVars.keys()].reduce((acc, v) => acc.split(`"${v}"`).join('X').split(v).join('X'), textWithoutQuoted);
        const legible = (() => {
          // un solo `az`, y es la primera palabra del tramo (sin `eval`, `find`, `ssh` ni `watch` delante)
          if (!esAz(t[0]) || t.filter(esAz).length !== 1) return false;
          // el tramo entero: lo separan del resto separadores llanos, no una sustitución (`$(…)`, comillas invertidas)
          // que el lector corta en otro tramo
          const SEP_LLANO = new Set(['', ';', '&&', '||', '|', '|&', '&', '\n']);
          if (!SEP_LLANO.has(sep) || (iParte > 0 && !SEP_LLANO.has(partes[iParte - 1].sep))) return false;
          // lo que el shell cambia (sustituciones, variables, barras, llaves) o az lee de un archivo, mirado en el texto
          // crudo del tramo: las palabras ya vienen sin las sustituciones
          if (/[\\$`{}]/.test(textForCheck) || /(?:^|[\s=])@/.test(texto)) return false;
          let servidores = 0;
          let sueltas = 0;            // las palabras que no son bandera ni su valor: sql, server, el subgrupo y el verbo
          let esperaValor = false;
          const SIN_VALOR = new Set(['--yes', '-y', '--only-show-errors', '--no-wait']);
          let ultimaBandera = -1;
          let primeraRedireccion = Infinity;
          for (let i = 1; i < t.length; i++) {
            const w = String(t[i]);
            // un valor entre comillas de los de arriba, como valor de su bandera (aparte o pegado con `=`)
            const gluedFlag = w.startsWith('--') && w.includes('=') ? w.slice(0, w.indexOf('=')) : null;
            const isQuotedValue = quotedAllowed.has(`${t[i - 1]}\u0000${w}`)
              || (gluedFlag !== null && quotedAllowed.has(`${gluedFlag}\u0000${w.slice(w.indexOf('=') + 1)}`))
              || ((t[i - 1] === '--server' || t[i - 1] === '-s') && serverVars.has(w))
              || (/^(--server|-s)=/.test(w) && serverVars.has(w.slice(w.indexOf('=') + 1)));
            // lo que el shell cambia o az lee de un archivo no se puede leer acá
            if ((!isQuotedValue && /[\\$`{}]/.test(w)) || /(?:^|=)@/.test(w)) return false;
            if (/[<>]/.test(w)) {
              if (w === '2>&1') { primeraRedireccion = Math.min(primeraRedireccion, i); continue; }
              if (REDIRECCION_COMUN.test(w)) {
                const destino = t[i + 1];
                if (destino === undefined || /^-|[&|<>]/.test(String(destino))) return false;
                primeraRedireccion = Math.min(primeraRedireccion, i);
                i++;
                continue;
              }
              if (REDIRECCION_PEGADA.test(w)) { primeraRedireccion = Math.min(primeraRedireccion, i); continue; }
              return false;
            }
            if (/[&|;]/.test(w)) return false;
            if (!w.startsWith('-')) {
              if (esperaValor) esperaValor = false;
              else sueltas++;
              continue;
            }
            const bandera = w.includes('=') ? w.slice(0, w.indexOf('=')) : w;
            esperaValor = !w.includes('=') && !SIN_VALOR.has(bandera);
            if (!BANDERAS_DE_REGLA.has(bandera)) return false;
            if (bandera === '--server' || bandera === '-s') {
              servidores++;
              // el servidor, un nombre simple: lo que tiene barras o extensión el freno lo toma por archivo
              const escrito = String((w.includes('=') ? w.slice(w.indexOf('=') + 1) : t[i + 1]) || '');
              const valor = serverVars.has(escrito) ? serverVars.get(escrito) : escrito;
              if (!NOMBRE_SIMPLE.test(valor)) return false;
            }
            ultimaBandera = i;
          }
          // un servidor, una vez; y las redirecciones después de la última bandera
          return servidores === 1 && sueltas === 4 && primeraRedireccion > ultimaBandera;
        })();
        const nombreEsObjeto = !rutaDudosa && rutaLimpia.length === 3 && rutaLimpia[0] === 'server'
          && SUBGRUPOS_CON_NOMBRE_PROPIO.has(rutaLimpia[1]) && legible;
        // el `-n` de otro programa delante de az (`watch -n5 az …`) no es de az: `iDelAz`, de arriba
        for (let i = 1; i < t.length; i++) {
          // `az sql server update|show|delete -n <nombre>`: ahí el servidor es el recurso mismo
          const esSqlServer = t.includes('sql') && t.includes('server') && !nombreEsObjeto && i > iDelAz;
          const esFlagServidor = (esBanderaServidor(t[i]) || (t[i] === '-s' && t.includes('sql') && !sinFlagS) ||
                                  (esSqlServer && (t[i] === '-n' || t[i] === '--name' || t[i] === '--nam' || t[i] === '--na')));
          // una variable leída arriba (`serverVars`) vale lo que tenía al correr el az, no su última asignación del comando
          const delServidor = (v) => (serverVars.has(String(v)) ? serverVars.get(String(v)) : crudoDe(texto, v));
          if (esFlagServidor && t[i + 1] !== undefined) agregar(delServidor(t[i + 1]), 'az');
          const igual = /^--server[=:](.+)$/.exec(t[i]);
          if (igual) agregar(delServidor(igual[1]), 'az');
          // las formas pegadas: `-sX`, `-s=X`, la abreviada con `=`, `--original-server=X`; y, donde `-n` es el servidor, `-nX`,
          // `-n=X`, `--name=X`
          const pegado = pegadoServidor(t[i]);
          if (pegado) agregar(delServidor(pegado), 'az');
          const nombrePegado = esSqlServer ? /^(?:-n=?|--name[=:]|--nam[=:]|--na[=:])(.+)$/.exec(t[i]) : null;
          if (nombrePegado) agregar(crudoDe(texto, nombrePegado[1]), 'az');
          const rec = RECURSO_SQL.exec(t[i]);
          if (rec) agregar(rec[1], 'recurso');
        }
        // `az resource delete -n <s> --resource-type Microsoft.Sql/servers` y `--parent servers/<s>`: el servidor sale del
        // nombre y del tipo (los `--ids` ya los lee la línea de arriba)
        const iAz = t.findIndex(esAz);
        if (iAz >= 0 && t.slice(iAz + 1).some((x) => x.toLowerCase() === 'resource') && !t.includes('--ids')) {
          for (const srv of recursosDeAzResource(t.slice(iAz + 1)).servidores) agregar(crudoDe(texto, srv), 'recurso');
        }
      }
    }

    // 3. cadenas de conexión y URLs, en cualquier comando que no sea una herramienta de texto. Un `echo` o un `printf`
    // adentro de una sustitución sí cuentan: lo que imprimen son sus palabras, y son palabras del comando de afuera
    // (`--connection $(echo Server=<host>)`); el lector los deja en un tramo propio, detrás del `$(` o de la comilla
    // invertida. Las demás herramientas de texto no imprimen sus palabras (`$(grep -o 'Server=…' x)` es un patrón). No
    // cuentan detrás de un `<(` o un `>(` (lo que imprimen va a un archivo, no a una palabra), ni cuando el comando de
    // afuera es otra herramienta de texto (`echo $(printf …)` sólo vuelve a imprimir). El de afuera se sabe sólo si el
    // tramo anterior empieza el comando: si viene de otra sustitución (una hermana, `$(a) $(b)`, o la que lo encierra),
    // su primera palabra puede no ser el programa, y la salida cuenta
    const antes = iParte > 0 ? partes[iParte - 1] : null;
    // (y ninguna sustitución quedó abierta antes: `$(true; echo $(printf …))` corre adentro de otra)
    let abiertas = 0;
    for (let q = 0; q < iParte - 1; q++) abiertas += partes[q].sep === '$(' || partes[q].sep === '(' ? 1 : partes[q].sep === ')' ? -1 : 0;
    const empiezaElComando = abiertas <= 0 && (iParte <= 1 || !['$(', '(', ')'].includes(partes[iParte - 2].sep));
    const afuera = antes && empiezaElComando ? basename(sinComillasDelShell(String(antes.texto).trim().split(/\s+/)[0] || '')) : '';
    const salidaDeUnaSustitucion = antes !== null && (prog === 'echo' || prog === 'printf')
      && (antes.sep === '$(' || antes.sep === '(') && !/[<>]\s*$/.test(String(antes.texto)) && !TEXTUALES.has(afuera);
    if (!TEXTUALES.has(prog) || salidaDeUnaSustitucion) {
      let m; CONEXION.lastIndex = 0;
      // las palabras del tramo entero, con las asignaciones del principio: una cadena ahí no es prosa
      const palabrasDelTramo = tokens(texto);
      const prefijoDelTramo = String(texto).slice(0, String(texto).length - sinPrefijo.length);
      CONEXION.lastIndex = 0;
      while ((m = CONEXION.exec(prefijoDelTramo))) {
        // el nombre de la asignación, no su valor; el valor se sigue leyendo desde su `=`
        if (!m[1] || /\s/.test(m[1])) { CONEXION.lastIndex = igualDeLaClave(m); continue; }
        const valorAsignado = sinComillas(m[3]).trim();
        if (esServidorLocalDeCadena(valorAsignado)) continue;
        if (valorAsignado && !LLAMADA_DE_CODIGO.test(valorAsignado)) agregar(valorAsignado.replace(/^tcp:/i, ''), 'cadena', CLAVE_SOLO_SERVIDOR.test(m[2]));
      }
      CONEXION.lastIndex = 0;
      while ((m = CONEXION.exec(sinPrefijo))) {
        if (enProsa(palabrasDelTramo, m[2], sinComillas(m[3]).trim())) continue;
        let valor = sinComillas(m[3]).trim();
        // el valor sin comillas se corta en el primer espacio: un archivo con espacio en el nombre (`Data Source=data\my
        // app.db`) llegaba partido y parecía `servidor\instancia`. Con una barra, se lee hasta el `;`, la comilla o la
        // próxima opción del comando (un espacio y `-` o `/`): `Server=srv\SQLEXPRESS --project X` no se traga `--project`
        // El servidor se juzga siempre con el valor cortado: lo leído de más sólo vale si arma un archivo con espacio en
        // el nombre (`carpeta\nombre con espacio.ext`, sin otra barra), nunca para sacar un `servidor\instancia` de la regla
        if (!/^["']/.test(m[3]) && valor.includes('\\')) {
          // un recorrido, sin expresiones que puedan volver atrás: hasta `;`, comilla, paréntesis o un espacio con `-`/`/`
          const after = sinPrefijo.slice(m.index + m[0].length);
          let end = 0;
          while (end < after.length && !';"\')'.includes(after[end])) {
            if (/\s/.test(after[end])) {
              let next = end;
              while (next < after.length && /\s/.test(after[next])) next++;
              if (after[next] === '-' || after[next] === '/') break;
            }
            end++;
          }
          const whole = (valor + after.slice(0, end)).trim();
          const parts = whole.split('\\');
          // y sólo si el shell lo entrega en UNA palabra (entre comillas): sin comillas, lo de después del espacio es otro
          // argumento (`Server=srv\SQLEXPRESS out.sql`) y el servidor es el del valor cortado
          const oneWord = t.some((w) => String(w).includes(whole));
          const last = parts[parts.length - 1];
          const fileWithSpace = oneWord && parts.length >= 2 && !parts.some((x) => x.includes('/'))
            && !FIN_DE_SERVIDOR.test(parts[0]) && parts.slice(1).some((x) => /\s/.test(x)) && /\.[a-z0-9]+$/i.test(last);
          if (whole !== valor && fileWithSpace) valor = whole;
        }
        if (!valor || LLAMADA_DE_CODIGO.test(valor)) continue;
        agregar(valor.replace(/^tcp:/i, ''), 'cadena', CLAVE_SOLO_SERVIDOR.test(m[2]));
      }
      // y la cadena como la arma el shell, que junta los pedazos pegados de una palabra: `Server=""<host>`,
      // `"Server="<host>`, `Ser\ver=<host>` le llegan al programa como `Server=<host>`, y la lectura del texto crudo
      // veía un valor vacío o un pedazo (T-1040). Sólo suma servidores: lo que la lectura cruda ya nombró sigue nombrado.
      // El servidor local se saltea como en las asignaciones del principio: `CONN="Server=(localdb)\…" dotnet test` pasa
      for (const { valor, clave } of conexionesComoLasArmaElShell(texto, vars, expandir)) {
        if (!valor || LLAMADA_DE_CODIGO.test(valor) || esServidorLocalDeCadena(valor)) continue;
        agregar(valor.replace(/^tcp:/i, ''), 'cadena', CLAVE_SOLO_SERVIDOR.test(clave));
      }
      const url = URL_SQL.exec(sinPrefijo);
      if (url) agregar(url[1], 'url');
    }
    const rec = RECURSO_SQL.exec(sinPrefijo);
    if (rec && prog !== 'az') agregar(rec[1], 'recurso');
  }
  // 4. una bandera de servidor que el shell arma y el lector no ve (`$E-S`, `-$""S`, `-[S]`, `-{S,Q}`, `\\-S`): con un
  // señuelo delante (`-S localhost`) el cliente se conectaba al servidor de la escondida y el freno juzgaba el señuelo.
  // No se sabe qué valor toma: es desconocido
  // En el código de un intérprete sólo cuenta un cliente escrito suelto al principio de un tramo (un guion de PowerShell):
  // `if 'sqlcmd' in l: print(l)` se partía como un cliente con argumentos. Lo que el código le pasa a la consola
  // (`os.system`, `execSync`) ya se juzga aparte, como comando (T-1763)
  const escondida = banderaDeServidorEscondida(textoEntero, vars, expandir, esCodigo);
  if (escondida !== null) out.push({ host: null, crudo: escondida, via: 'cliente' });
  // 5. la cadena de conexión que el shell arma con una expansión, en la clave o en el valor (T-1045)
  for (const { valor, clave, soloSiProduccion } of conexionesConExpansion(textoEntero, vars)) {
    if (LLAMADA_DE_CODIGO.test(valor)) continue;
    const desde = out.length;
    // una sustitución de proceso (`<(…)`) no es una variable que se pueda resolver: desconocido
    if (/[<>]\(/.test(valor) && !soloSiProduccion) out.push({ host: null, crudo: valor, via: 'cadena' });
    else agregar(valor.replace(/^tcp:/i, ''), 'cadena', clave !== null && CLAVE_SOLO_SERVIDOR.test(clave));
    // con una clave que no se sabe si es la del servidor, frena sólo un servidor declarado de producción
    if (soloSiProduccion) {
      for (let k = desde; k < out.length; k++) {
        if (out[k].host === null) out[k].benigno = true;
        else out[k].soloSiProduccion = true;
      }
    }
  }
  // el mismo host nombrado dos veces se decide una sola
  const vistos = new Set();
  return out.filter((n) => { const k = `${n.host}|${n.crudo}|${!!n.soloSiProduccion}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
}

/**
 * Devuelve el token TAL CUAL aparecía en el texto (con `$VAR` sin resolver) si se puede ubicar. Si el token está escrito
 * tal cual en el texto, es él: una variable de OTRA palabra que aparece antes no lo reemplaza. Antes ganaba la primera
 * variable del tramo, y con `X=<prueba>; sqlcmd -v a=$X -S <producción>` el servidor de producción se juzgaba como
 * `$X`, que se resolvía a la base de prueba, y el comando pasaba. También escrito por partes, con comillas o barras en
 * el medio (`acme-"sql"…`, `acme\-sql`): el texto se mira además sin comillas ni barras. Si no está escrito así pero el
 * lector lo armó (`$'acme\x2dsql…'`, una línea partida con barra), es el que recibe el programa: se juzga él, no una
 * variable de otra palabra. Sólo sin valor, la primera variable del texto: algo que no es literal, del lado seguro.
 */
// El valor de un cliente escrito SIN comillas llega al programa como lo deja el shell: cada barra se come y deja el
// carácter de al lado (`acme\-sql-staging…` es `acme-sql-staging…`; `srv\\inst` es `srv\inst`; `srv\\\inst` también).
// Entre comillas la barra queda, y ahí separa una instancia. Se mira la palabra CRUDA que sigue a la bandera (`-S`, o
// pegada a ella): se des-escapa sólo si en todas las veces que aparece la bandera esa palabra no trae comillas ni `$`
// ni comillas invertidas, y es el valor leído. Una ocurrencia del mismo texto en otro lado (dentro de otras comillas o
// como argumento suelto) no cuenta
function palabrasCrudas(texto) {
  const out = [];
  let w = '';
  let simple = false;
  let doble = false;
  const s = String(texto);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!simple && c === '\\' && i + 1 < s.length) { w += c + s[i + 1]; i++; continue; }
    if (!doble && c === "'") simple = !simple;
    else if (!simple && c === '"') doble = !doble;
    if (!simple && !doble && /[\s;&|()]/.test(c)) { if (w) out.push(w); w = ''; continue; }
    w += c;
  }
  if (w) out.push(w);
  return out;
}
function comoLoDejaElShell(texto, valor, bandera, vecesQueLaVeElLector) {
  const v = String(valor);
  if (!v.includes('\\') || !bandera) return v;
  // lo que el shell expande o redirige y este recorrido no sigue (llaves, `$'…'`, comillas invertidas, `<` y `>`) puede
  // armar otra bandera con otro valor: no se des-escapa
  if (/[{}`<>]|\$'/.test(String(texto))) return v;
  const b = String(bandera);
  let visto = false;
  // un blanco que no es espacio, tab ni salto de línea (un retorno de carro, un espacio duro) cambia cómo se parten las
  // palabras: no se des-escapa
  if (/[^\x20-\x7e\t\n]/.test(String(texto))) return v;
  const palabras = palabrasCrudas(texto);
  // la bandera escrita con comillas o barras, sola o pegada a su valor (`-"S"`, `\-S'…'`, `"-S"'…'`), es la misma para
  // el programa: no se sabe cuál valor usa
  const comoLaVeElPrograma = (w) => w.replace(/\\(.)/g, '$1').replace(/["']/g, '');
  if (palabras.some((w) => !w.startsWith(b) && comoLaVeElPrograma(w).startsWith(b))) return v;
  // el texto crudo tiene que ver la bandera tantas veces como el lector: si no, una está escondida
  const vecesEnElCrudo = palabras.filter((w) => w === b || (w.startsWith(b) && w.length > b.length)).length;
  if (vecesQueLaVeElLector !== undefined && vecesEnElCrudo !== vecesQueLaVeElLector) return v;
  for (let k = 0; k < palabras.length; k++) {
    let crudo = null;
    if (palabras[k] === b && k + 1 < palabras.length) crudo = palabras[k + 1];
    else if (palabras[k].startsWith(b) && palabras[k].length > b.length) crudo = palabras[k].slice(b.length).replace(/^[:=]/, '');
    if (crudo === null) continue;
    if (/['"$`]/.test(crudo)) return v;
    if (crudo === v) visto = true;
  }
  return visto ? v.replace(/\\(.)/g, '$1') : v;
}

// Cómo nombra el servidor cada cliente: las formas que el cliente acepta, no sólo la escrita en CLIENTES.
//   cortas: bandera de una letra, sola o pegada a su valor (`-S x`, `-Sx`); `barra`: también con `/` en lugar del guion
//     (`/S x`, las herramientas de Windows), y pegada sólo a un valor sin `/` (`/Sx`; `/Scripts/a.sql` es una ruta)
//   largas: sola, o pegada a su valor con `=` o `:`; `abrevia`: también un prefijo de al menos esas letras (argparse y
//     PowerShell aceptan uno que no sea ambiguo: `--serve`, `-ServerI`); `guion`: también con `-` en lugar de `/`
//     (sqlpackage acepta los dos)
//   caja: sin distinguir mayúsculas (en sqlcmd y compañía `-s` es el separador de columnas: ahí sí se distinguen)
// Las palabras de las herramientas de Windows que llevan un archivo detrás (`-i /Seed.sql`, `bcp t in /Sdatos.dat`)
const OPCIONES_CON_ARCHIVO = { sqlcmd: ['-i', '-o'], osql: ['-i', '-o'], bcp: ['-i', '-o', '-f', '-e', 'in', 'out', 'queryout', 'format'] };
Object.setPrototypeOf(OPCIONES_CON_ARCHIVO, null);
const FORMAS_DE_SERVIDOR = {
  sqlcmd: { cortas: ['-S'], barra: true, largas: ['--server'] },
  bcp: { cortas: ['-S'], barra: true },
  osql: { cortas: ['-S'], barra: true },
  'mssql-cli': { cortas: ['-S'], largas: ['--server'], abrevia: 3 },
  sqlps: { cortas: ['-S'], caja: true },
  tsql: { cortas: ['-H', '-S'] },
  mssql: { cortas: ['-s'], largas: ['--server'], caja: true },
  usql: {},
  'invoke-sqlcmd': { largas: ['-ServerInstance'], abrevia: 4, caja: true },
  sqlpackage: { largas: ['/TargetServerName', '/tsn', '/SourceServerName', '/ssn'], guion: true, caja: true },
};
Object.setPrototypeOf(FORMAS_DE_SERVIDOR, null);

/**
 * ¿Esta palabra es una bandera de servidor del cliente? `{ sola: true }` si el valor va en la palabra que sigue,
 * `{ valor, prefijo }` si va pegado (el prefijo es la bandera sin el `=`/`:`), o null.
 */
function banderaDeServidor(cliente, palabra) {
  const formas = FORMAS_DE_SERVIDOR[cliente];
  if (!formas) return null;
  const w = String(palabra);
  const caja = (x) => (formas.caja ? x.toLowerCase() : x);
  const ww = caja(w);
  for (const b of formas.cortas || []) {
    const conGuion = caja(b);
    const conBarra = formas.barra ? caja(`/${b.slice(1)}`) : null;
    if (ww === conGuion || ww === conBarra) return { sola: true };
    if (ww.startsWith(conGuion) && w.length > b.length) {
      const valor = w.slice(b.length).replace(/^[:=]/, '');
      if (valor) return { valor, prefijo: w.slice(0, b.length) };
    }
    if (conBarra && ww.startsWith(conBarra) && w.length > b.length) {
      const valor = w.slice(b.length).replace(/^[:=]/, '');
      if (valor && !valor.includes('/')) return { valor, prefijo: w.slice(0, b.length), barra: true };
    }
  }
  const esLarga = (x) => {
    const xx = caja(x);
    return (formas.largas || []).some((b) => {
      const escritas = formas.guion ? [b, `-${b.slice(1)}`] : [b];
      return escritas.some((e) => {
        const ee = caja(e);
        return xx === ee || (formas.abrevia && x.length >= formas.abrevia && ee.startsWith(xx) && xx.startsWith(ee.slice(0, 2)));
      });
    });
  };
  if (esLarga(w)) return { sola: true };
  const corte = /^([^=:]+)[=:](.*)$/.exec(w);
  if (corte && corte[2] && esLarga(corte[1])) return { valor: corte[2], prefijo: corte[1] };
  return null;
}

/** La primera palabra desde `k` que no es una redirección (`2>/dev/null`, `>`, `out`, `2>&1`, `<x`): el shell las saca. */
function trasLasRedirecciones(t, k) {
  const SOLA = /^(?:\d+|\{[A-Za-z_]\w*\})?(?:<<<|<<-?|<>|>>?[|!]?|>&|<&|&>>?|<)$/;
  const PEGADA = /^(?:\d+|\{[A-Za-z_]\w*\})?(?:<<<|<>|>>?[|!]?|>&|<&|&>>?|<)./;
  while (k < t.length) {
    const w = String(t[k]);
    if (SOLA.test(w)) k += 2;
    else if (PEGADA.test(w)) k += 1;
    else break;
  }
  return k;
}

// Las formas de la bandera de servidor de un cliente, escritas solas: la corta, con barra, la larga y cada abreviatura
const formasCache = new Map();
function formasSolas(cliente) {
  if (formasCache.has(cliente)) return formasCache.get(cliente);
  const formas = FORMAS_DE_SERVIDOR[cliente] || {};
  const lista = [];
  for (const b of formas.cortas || []) { lista.push(b); if (formas.barra) lista.push(`/${b.slice(1)}`); }
  for (const b of formas.largas || []) {
    for (const e of formas.guion ? [b, `-${b.slice(1)}`] : [b]) {
      lista.push(e);
      if (formas.abrevia) for (let n = formas.abrevia; n < e.length; n++) lista.push(e.slice(0, n));
    }
  }
  const validas = [...new Set(lista)].filter((s) => banderaDeServidor(cliente, s) !== null);
  formasCache.set(cliente, validas);
  return validas;
}

// Las piezas de un patrón de shell (lo que devuelve expandWord): una letra fija, `*`, `?` o una clase `[…]`
function piezasDelPatron(p) {
  const out = [];
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\' && i + 1 < p.length) { out.push({ fija: p[++i] }); continue; }
    if (c === '*') { if (!out.length || out[out.length - 1].comodin !== '*') out.push({ comodin: '*' }); continue; }
    if (c === '?') { out.push({ comodin: '?' }); continue; }
    if (c === '[') {
      const k = p.indexOf(']', i + 2);
      if (k > 0) { out.push({ clase: p.slice(i + 1, k) }); i = k; continue; }
    }
    out.push({ fija: c });
  }
  return out;
}

const MAX_PIEZAS = 48;                      // más que la bandera más larga con sus comodines delante
/**
 * ¿Lo que arma este patrón puede EMPEZAR con una bandera de servidor (sola o pegada a su valor)? Un comodín o una
 * variable puede poner el guion o la barra (`$E-S`, `${x}-S`), pero no las letras de la bandera: así `"$DIR/$f"` o
 * `"$APP-$ENV"` no cuentan. La forma con barra (`/S`) sólo cuenta con la barra escrita al principio: `"$D"/Setup.sql`
 * es una ruta. Un guion escrito seguido de una variable o una sustitución sí cuenta: es una opción cuya letra no se ve.
 * Con `soloComodines` (la palabra no tiene variables ni sustituciones) un `*` no pone nada: para que
 * `*Setup*.sql` o `?Setup.sql` arme una bandera haría falta un archivo que empiece con guion.
 */
function empiezaConBandera(p, cliente, soloComodines = false) {
  const piezas = piezasDelPatron(p).slice(0, MAX_PIEZAS);
  if (!piezas.some((x) => x.fija !== undefined || x.clase !== undefined)) return false;
  // un guion escrito y después lo que arma una variable o una sustitución (`-$(echo S)`, `-${E:-S}`, `-$X`): la letra
  // de la opción no se ve
  if (!soloComodines && piezas[0].fija === '-' && piezas[1] && piezas[1].comodin === '*') return true;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  const parte = (x) => (x.fija !== undefined ? esc(x.fija)
    : x.clase !== undefined ? `[${/^[!^]/.test(x.clase) ? '^' + x.clase.slice(1) : x.clase}]`.replace(/\\/g, '\\\\')
      : x.comodin === '*' ? (soloComodines ? '' : '[-/]*') : (soloComodines ? '(?!)' : '[-/]'));
  const nocase = FORMAS_DE_SERVIDOR[cliente].caja ? 'i' : '';
  let cuerpo = '';
  for (let k = 0; k < piezas.length; k++) {
    cuerpo += parte(piezas[k]);
    let re;
    try { re = new RegExp(`^${cuerpo}$`, nocase); } catch { return true; }
    for (const f of formasSolas(cliente)) {
      if (f.startsWith('/') && piezas[0].fija !== '/') continue;
      if (re.test(f)) return true;
    }
  }
  return false;
}

/**
 * La primera palabra de un cliente de base que el shell puede volver una bandera de servidor y que el lector no lee como
 * tal, o null. El shell la arma de variables, sustituciones, comodines, llaves o barras (`$E-S`, `-$""S`, `$@-S`, `-[S]`,
 * `-{S,Q}`, `\-S`, `$E-S<servidor>`), y el cliente toma el último servidor que recibe. Una palabra que es SÓLO una
 * variable o una sustitución (`$PASS`, `"$F"`) no cuenta, salvo que el mismo comando le dé un valor que es una bandera
 * (`F=-S; … $F`) o que su texto escriba la bandera (`${x:--S}`, `$(echo -S)`): es el valor de otra bandera, y frenarla
 * frenaría el trabajo de todos los días. Una palabra que el shell no deja medir a tiempo (demasiadas llaves) cuenta.
 */
const NOMBRA_CLIENTE = new RegExp(Object.keys(FORMAS_DE_SERVIDOR).map((c) => c.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('|'), 'i');
const MAX_PATRONES = 256;                   // patrones por palabra: las llaves crecen de a multiplicaciones
function banderaDeServidorEscondida(texto, vars = {}, expandir = null, soloSuelto = false) {
  // sin un cliente no hay nada que partir; el nombre se busca sin barras de escape (`s\qlcmd` es sqlcmd)
  if (!texto || !NOMBRA_CLIENTE.test(String(texto).replace(/\\/g, ''))) return null;
  const sp = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js'));
  const segs = sp.lex(String(texto), { keepSubst: true });
  let fuentes = null;
  for (let s = 0; s < segs.length; s++) {
    const seg = segs[s];
    const palabras = [];
    let destino = false;
    let conEntrada = false;
    for (const x of sp.lexWords(seg.texto)) {
      if (x.type === 'redir') { destino = !/^<<-?$/.test(x.op); if (/^</.test(x.op || '')) conEntrada = true; continue; }
      if (destino) { destino = false; continue; }           // el archivo de una redirección no es un argumento
      palabras.push(x.raw);
    }
    // un programa que lee o mueve texto (`grep sqlcmd *Setup*`, `cp sqlcmd …`, `git add sqlcmd …`) no corre el cliente
    const primera = palabras.find((w) => !ASIGNACION.test(w));
    const programa = primera === undefined ? '' : basename(sinComillas(primera));
    if (programa !== 'find' && (LECTORES_DE_TEXTO.has(programa) || /^(?:vim?|nano|emacs|open)$/.test(programa))) continue;
    let cliente = null;
    for (let n = 0; n < palabras.length; n++) {
      const raw = palabras[n];
      if (vencido()) return raw;                            // sin tiempo para mirar: lo que queda cuenta
      let e;
      try { e = sp.expandWord(raw, { budget: new sp.ExpansionBudget(MAX_PATRONES) }); } catch { e = null; }
      if (cliente === null) {
        if (soloSuelto && (raw !== primera || !/^[\w./-]+$/.test(raw))) continue;
        let nombre = '';
        if (e && e.patterns.length === 1 && !e.glob) nombre = nombreDeClienteEn(sp.patternToLiteral(e.patterns[0])) || '';
        else if (e && e.unknown && PROGRAMA_EN_VARIABLE.test(sinComillas(raw))) {
          // el cliente que sale de una variable que el mismo comando define (`SQLCMD=/opt/…/sqlcmd; $SQLCMD …`), en
          // cualquier posición (detrás de `sudo`, `if`, `xargs`), como el cliente escrito (T-1845)
          const d = clienteDeVariable(raw, vars, texto);
          if (d && !d.soloProduccion) nombre = d.clientes[0];
        }
        if (FORMAS_DE_SERVIDOR[nombre]) {
          cliente = nombre;
          const oculta = entradaDeXargsOculta(palabras.slice(0, n), palabras.slice(n + 1), s > 0 ? segs[s - 1] : null, sp, conEntrada);
          if (oculta !== null) return oculta;
        }
        continue;
      }
      if (!e || e.exhausted || e.undecidable) return raw;
      // el lector la toma por bandera de servidor (sola o con su valor pegado): no está escondida
      const comoLaLee = sp.tokens(raw)[0];
      if (comoLaLee !== undefined && banderaDeServidor(cliente, comoLaLee) !== null) continue;
      if (e.patterns.length === 1 && !e.unknown && !e.glob && sp.patternToLiteral(e.patterns[0]) === comoLaLee) continue;
      const soloComodines = !/[$`]/.test(raw);
      if (e.patterns.some((p) => empiezaConBandera(p, cliente, soloComodines))) return raw;
      const deArchivo = (OPCIONES_CON_ARCHIVO[cliente] || []).includes(String(sp.tokens(palabras[n - 1] || '')[0] || ''));
      if (soloComodines && e.glob && !deArchivo && e.patterns.some((p) => comodinArmaBandera(p, cliente, palabras[n + 1]))) return raw;
      if (!e.unknown) continue;
      // un arreglo o las posiciones (`"${a[@]}"`, `$a` de zsh, `"$@"`, `$1`) con una bandera de servidor en otro tramo
      // (`a=(-S <servidor>)`, `set -- -S <servidor>`, los argumentos de una función)
      if (fuentes === null) fuentes = fuentesDeArreglos(texto, segs, sp);
      if (arregloConBandera(fuentes, raw, cliente)) return raw;
      // la variable que el mismo comando define: su valor, partido en palabras como lo parte bash
      const valor = expandir && !/\$\(|`/.test(raw) ? expandir(raw, vars) : null;
      if (valor !== null && String(valor).split(/\s+/).some((w) => w && banderaDeServidor(cliente, w) !== null)) return raw;
      // la bandera escrita como valor por defecto de una variable (`${x:--S}`, `${x--S}`) o como lo que imprime una
      // sustitución con echo o printf (`$(echo -S)`): las palabras de ese texto, como bandera de servidor
      const escritos = [...raw.matchAll(/\$\{[A-Za-z_]\w*:?[-=+?]([^}]*)\}/g)].map((m) => m[1])
        .concat([...raw.matchAll(/(?:\$\(|`)\s*(?:echo|printf)\s+([^)`]*)/g)].map((m) => m[1]));
      if (escritos.some((x) => sinComillas(x).split(/\s+/).some((w) => w && banderaDeServidor(cliente, w) !== null))) return raw;
    }
  }
  return null;
}

/**
 * ¿Un comodín escrito (sin variables) puede armar una bandera de servidor con el nombre de un archivo de la carpeta?
 * `-?` arma `-S` si hay un archivo que se llama así, y entonces la palabra que sigue es el servidor; `-*` puede armar
 * además la bandera pegada a su valor. Sólo cuenta con el guion (o la barra) escrito al principio: `*.sql` no arma una
 * opción. Sin palabra detrás, la bandera sola no lleva servidor (`sqlcmd -?` es la ayuda)
 */
function comodinArmaBandera(p, cliente, siguiente) {
  const piezas = piezasDelPatron(p).slice(0, MAX_PIEZAS);
  if (!piezas.length || (piezas[0].fija !== '-' && piezas[0].fija !== '/')) return false;
  if (!piezas.some((x) => x.comodin !== undefined || x.clase !== undefined)) return false;
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  let cuerpo = '';
  for (const x of piezas) {
    cuerpo += x.fija !== undefined ? esc(x.fija)
      : x.clase !== undefined ? `[${/^[!^]/.test(x.clase) ? '^' + x.clase.slice(1) : x.clase}]`.replace(/\\/g, '\\\\')
        : x.comodin === '*' ? '.*' : '.';
  }
  let re;
  try { re = new RegExp(`^${cuerpo}$`, FORMAS_DE_SERVIDOR[cliente].caja ? 'i' : ''); } catch { return true; }
  const conValor = siguiente !== undefined && !String(siguiente).startsWith('-');
  // la bandera pegada a su valor (`-?<servidor>` con un archivo `-S<servidor>`): un comodín donde va la letra
  const letra = piezas[0].fija === '-' && piezas[1] && (piezas[1].comodin !== undefined || piezas[1].clase !== undefined)
    && piezas.length > 2;
  return letra || formasSolas(cliente).some((f) => (f.startsWith('/') ? piezas[0].fija === '/' : piezas[0].fija === '-')
    && ((conValor && re.test(f)) || re.test(`${f}x`)));
}

/**
 * Los cuerpos de las funciones que define un texto de shell (`f() { …; }`, `f() ( … )`, `function f { …; }`), por nombre:
 * el texto entre la llave o el paréntesis que abre y el que la cierra. Se saltan las comillas, los comentarios (`# it's`)
 * y los cuerpos de los heredocs, y en un cuerpo entre paréntesis el `)` de un patrón de `case` no lo cierra (T-1412). Un
 * cuerpo que no cierra es todo el resto del texto, por el lado seguro, y dos definiciones del mismo nombre se juntan. Hasta
 * MAX_FUNCIONES: las de más quedan en `sinLeer`, y quien llama a una juzga como un texto sin leer el resto del texto desde
 * la primera de más (`resto`), una sola vez (T-1413).
 */
const MAX_FUNCIONES = 256;
function cuerposDeFunciones(texto) {
  const out = new Map();
  out.sinLeer = new Set();
  const t = String(texto);
  if (!/\(\s*\)|\bfunction\b/.test(t)) return out;
  const s = conHeredocsEnBlanco(t);
  const re = /(?:^|[;&|\s({])(?:function\s+([A-Za-z_][\w.:-]*)\s*(?:\(\s*\)\s*)?([{(])|([A-Za-z_][\w.:-]*)\s*\(\s*\)\s*([{(]))/g;
  let m; let n = 0;
  while ((m = re.exec(s))) {
    const nombre = m[1] || m[3];
    const ini = m.index + m[0].length;
    if (++n > MAX_FUNCIONES) {
      out.sinLeer.add(nombre);
      if (out.resto === undefined) out.resto = t.slice(m.index);
      if (!out.has(nombre)) out.set(nombre, '');
      continue;
    }
    const fin = finDeCuerpo(s, ini, m[2] || m[4]);
    const cuerpo = t.slice(ini, fin < 0 ? t.length : fin);
    out.set(nombre, out.has(nombre) && !out.get(nombre).includes(cuerpo) ? `${out.get(nombre)}\n${cuerpo}` : cuerpo);
  }
  return out;
}
/** Las funciones de afuera más las propias, por nombre (dos cuerpos del mismo nombre se juntan). */
function unirFunciones(afuera, propias) {
  if (!afuera || !afuera.size) return propias;
  if (!propias.size) return afuera;
  const out = new Map(afuera);
  out.sinLeer = new Set([...(afuera.sinLeer || []), ...(propias.sinLeer || [])]);
  out.resto = [afuera.resto, propias.resto].filter((x) => x !== undefined).join('\n') || undefined;
  for (const [n, c] of propias) out.set(n, out.has(n) && !out.get(n).includes(c) ? `${out.get(n)}\n${c}` : c);
  return out;
}
/** El texto con los cuerpos de sus heredocs en blanco (los mismos renglones y el mismo largo): ahí no se buscan cierres. */
function conHeredocsEnBlanco(t) {
  let hs;
  try { hs = require(require('path').join(__dirname, '..', 'lib', 'shell-parse.js')).heredocs(t); } catch { return t; }
  if (!hs || !hs.length) return t;
  let out = ''; let desde = 0;
  for (const h of hs) {
    const ini = Math.max(desde, t.indexOf('\n', h.indice) + 1);
    if (ini <= 0 || h.fin <= ini) continue;
    out += t.slice(desde, ini) + t.slice(ini, h.fin).replace(/[^\n]/g, ' ');
    desde = h.fin;
  }
  return out + t.slice(desde);
}
/**
 * Dónde cierra el cuerpo que abre `abre` (`{` o `(`) justo antes de `i`: el índice del cierre, o -1 si no cierra. Lleva
 * una pila de lo abierto (llaves, paréntesis y `case`): el `)` de un patrón de `case` no cierra nada.
 */
function finDeCuerpo(s, i, abre) {
  const pila = [abre];
  let inicio = true;                                     // al principio de una palabra: ahí `#` abre un comentario
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; inicio = false; continue; }
    if (c === "'" || c === '"' || c === '`') {
      const conEscapes = c !== "'" || s[i - 1] === '$';  // `$'…'` lleva escapes; `'…'` no
      let j = i + 1;
      for (; j < s.length && s[j] !== c; j++) if (conEscapes && s[j] === '\\') j++;
      if (j >= s.length) return -1;
      i = j; inicio = false; continue;
    }
    if (c === '#' && inicio) { const f = s.indexOf('\n', i); if (f < 0) return -1; i = f - 1; continue; }
    if (inicio && /[A-Za-z_]/.test(c)) {
      const w = /^[A-Za-z_]\w*/.exec(s.slice(i, i + 64))[0];
      if (/^(?:[\s;&|()<>]|$)/.test(s[i + w.length] || '')) {
        if (w === 'case') pila.push('case');
        else if (w === 'esac' && pila[pila.length - 1] === 'case') pila.pop();
      }
      i += w.length - 1; inicio = false; continue;
    }
    if (c === '(') { pila.push('('); inicio = true; continue; }
    if (c === ')') { if (pila[pila.length - 1] === '(') { pila.pop(); if (!pila.length) return i; } inicio = true; continue; }
    if (c === '{') { pila.push('{'); inicio = false; continue; }
    if (c === '}') { if (pila[pila.length - 1] === '{') { pila.pop(); if (!pila.length) return i; } inicio = false; continue; }
    inicio = /[\s;&|<>]/.test(c);
  }
  return -1;
}

/**
 * Las palabras que llenan las posiciones o un arreglo en otro tramo del comando, por nombre (`@` para las posiciones):
 * `set -- …` y los argumentos de una llamada a una función definida en el mismo comando llenan las posiciones;
 * `a=(…)`, `a+=(…)` (también detrás de `declare -a`) y `read -a a` llenan el arreglo. Cada palabra como la lee el
 * shell, partida en blancos. Se calcula una vez por comando
 */
function fuentesDeArreglos(texto, segs, sp) {
  const out = new Map();
  const sumar = (nombre, palabras) => {
    if (!out.has(nombre)) out.set(nombre, []);
    for (const w of palabras) for (const x of String(w).split(/\s+/)) if (x) out.get(nombre).push(x);
  };
  const leer = (raw) => { try { return String(sp.tokens(raw)[0] || ''); } catch { return String(raw); } };
  // los nombres de las funciones que define el comando (`f() {…}`, `function f {…}`), sobre el texto entero: el lector
  // de tramos se come el `()`
  const funciones = new Set();
  const t0 = String(texto);
  for (let k = t0.indexOf('()'); k >= 0; k = t0.indexOf('()', k + 2)) {
    let a = k - 1;
    while (a >= 0 && /\s/.test(t0[a]) && k - a < 8) a--;
    const fin = a;
    while (a >= 0 && /[\w-]/.test(t0[a]) && fin - a < 64) a--;
    if (a < fin) funciones.add(t0.slice(a + 1, fin + 1));
  }
  const todas = t0.split(/\s+/);
  for (let n = 0; n + 1 < todas.length; n++) if (todas[n] === 'function') funciones.add(todas[n + 1].replace(/[(){;].*$/, ''));
  for (const { texto } of segs) {
    let crudas;
    try { crudas = sp.lexWords(String(texto)).map((x) => (x.type === 'redir' ? null : leer(x.raw))); } catch { continue; }
    const palabras = crudas.filter((x) => x !== null);
    let p = 0;
    while (p < palabras.length && ASIGNACION.test(palabras[p])) p++;
    const prog = palabras[p] || '';
    if (prog === 'set') sumar('@', palabras.slice(p + 1).filter((w) => w !== '--'));
    else if (funciones.has(prog)) sumar('@', palabras.slice(p + 1));
    else if (prog === 'read' && palabras.slice(p + 1).some((w) => /^-[A-Za-z]*[aA]/.test(w))) {
      const nombre = palabras.slice(p + 1).filter((w) => !w.startsWith('-')).pop();
      if (nombre) sumar(nombre, crudas.filter((x) => x !== null).slice(p + 1));
      // lo que entra por el here-string
      sumar(nombre || '@', sp.lexWords(String(texto)).filter((x, n, xs) => n > 0 && xs[n - 1].type === 'redir').map((x) => leer(x.raw)));
    }
    // las asignaciones de arreglo, en cualquier lugar del tramo
    const t = String(texto);
    for (let k = t.indexOf('=('); k >= 0; k = t.indexOf('=(', k + 2)) {
      let a = k - 1;
      if (t[a] === '+') a--;
      const fin = a;
      while (a >= 0 && /\w/.test(t[a]) && fin - a < 64) a--;
      if (a === fin) continue;
      let c = k + 2;
      let nivel = 1;
      let q = '';
      for (; c < t.length && nivel > 0; c++) {
        if (q) { if (t[c] === q) q = ''; continue; }
        if (t[c] === '\x22' || t[c] === '\x27') q = t[c];
        else if (t[c] === '(') nivel++;
        else if (t[c] === ')') nivel--;
      }
      sumar(t.slice(a + 1, fin + 1), palabrasCrudas(t.slice(k + 2, c - 1)).map(leer));
    }
  }
  return out;
}

/**
 * ¿La palabra lee un arreglo o las posiciones (`"${a[@]}"`, `$a` de zsh, `"$@"`, `$1`, `$argv`), y lo que los llena en otro
 * tramo del comando lleva una bandera de servidor del cliente? `fuentes` sale de `fuentesDeArreglos`
 */
function arregloConBandera(fuentes, raw, cliente) {
  const w = String(raw);
  for (let i = w.indexOf('$'); i >= 0; i = w.indexOf('$', i + 1)) {
    let j = i + 1;
    if (w[j] === '{') j++;
    let nombre = null;
    if (w[j] === '@' || w[j] === '*' || /[0-9]/.test(w[j] || '')) nombre = '@';
    else {
      let k = j;
      while (k < w.length && /\w/.test(w[k]) && k - j < 64) k++;
      if (k > j && /[A-Za-z_]/.test(w[j])) nombre = w.slice(j, k);
      if (nombre === 'argv') nombre = '@';
    }
    const valores = nombre === null ? null : fuentes.get(nombre);
    if (valores && valores.some((x) => banderaDeServidor(cliente, x) !== null)) return true;
  }
  return false;
}

/**
 * Si un `xargs` o un `parallel` de `antes` (las palabras del tramo delante del cliente) le agrega al cliente palabras que
 * no se ven, la palabra del lanzador; si no, null. Se ven sólo con un echo o un printf justo delante en la tubería (esas
 * las lee `textosEscondidos`); con un marcador (`-I {}`) las palabras van en su lugar, y eso se lee como siempre
 */
// Las opciones de los clientes de base que llevan su valor aparte (`-Q {}`, `-i {}`): ahí el marcador de xargs es un valor;
// detrás de cualquier otra (`-E {}`) puede llegar una bandera de servidor
const OPCIONES_CON_VALOR_DE_CLIENTE = new Set(['-Q', '-q', '-i', '-o', '-d', '-D', '-U', '-P', '-v', '-s', '-w', '-h', '-c',
  '-f', '-t', '-l', '-a', '-y', '-Y', '-m', '-K', '-z', '-Z', '-A', '-H', '-F', '-e', '-T', '-r', '-n']);
function entradaDeXargsOculta(antes, despues, previo, sp, conEntrada) {
  const leidas = antes.map((x) => String(sp.tokens(x)[0] || ''));
  let i = -1;
  for (let k = leidas.length - 1; k >= 0 && i < 0; k--) if (/^g?xargs$/.test(nombreDePrograma(leidas[k])) || esParallel(nombreDePrograma(leidas[k]))) i = k;
  if (i < 0) return null;
  // de un parallel también se lee saltando el valor de sus opciones (`parallel -j 4 sqlcmd`): vale la primera lectura
  // en la que el cliente es lo que corre
  const lecturas = [loQueCorreXargs(leidas, i), ...(esParallel(nombreDePrograma(leidas[i])) ? [loQueCorreXargs(leidas, i, true)] : [])];
  // el cliente tiene que ser lo que corre xargs (`xargs env sqlcmd`), no una palabra suya (`xargs grep sqlcmd`)
  const lectura = lecturas.find((l) => !sinEnvoltorios(l.resto).length);
  if (!lectura) return null;
  const { reemplaza, marcador, archivo } = lectura;
  if (reemplaza) {
    // el marcador como palabra suelta, no como valor de una opción (`-Q {}`, `-i {}`): ahí puede llegar una bandera
    const suelta = despues.map((x) => String(sp.tokens(x)[0] || '')).some((w, n, ws) => {
      const esMarcador = esParallel(nombreDePrograma(leidas[i])) ?/^\{[^\s{}]*\}/.test(w) : w.startsWith(marcador);
      return esMarcador && (n === 0 || !OPCIONES_CON_VALOR_DE_CLIENTE.has(String(ws[n - 1])));
    });
    return suelta ? antes[i] : null;
  }
  const prevProg = previo && previo.sep === '|' ? nombreDePrograma(String(sp.tokens(previo.texto.trim())[0] || '')) : '';
  if (!archivo && !conEntrada && !esParallel(nombreDePrograma(leidas[i])) &&(prevProg === 'echo' || prevProg === 'printf')) return null;
  return antes[i];
}

function crudoDe(texto, tokenDesEntrecomillado) {
  const written = String(texto);
  const token = String(tokenDesEntrecomillado);
  if (token && !/^\$/.test(token)) return token;
  if (token && (written.includes(token) || written.replace(/["'\\]/g, '').includes(token))) return token;
  const m = /\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/.exec(written);
  return m ? m[0] : token;
}

// ── integridad de la puerta (AC 11) y secuestro del shell (AC 12) ─────────────────────────────
function verificarPuerta() {
  const fs = require('fs'); const crypto = require('crypto'); const path = require('path');
  const raiz = costura('TYCON_PROD_ROOT') || '';
  const puerta = path.join(raiz, PUERTA);
  const referencia = path.join(raiz, '/opt/tycon/huellas.json');
  let hayPuerta = false;
  try { hayPuerta = fs.statSync(puerta).isFile(); } catch { hayPuerta = false; }
  let ref = null;
  try { ref = JSON.parse(fs.readFileSync(referencia, 'utf8')); } catch { ref = null; }
  // Máquina sin el freno instalado (no hay puerta ni huellas): la forma canónica no se frena — el
  // comando va a fallar solo, y frenarlo no agrega nada. Este hook sólo corre instalado.
  if (!hayPuerta && !ref) return null;
  if (!ref || !ref[PUERTA]) return 'la puerta existe pero no hay huella de referencia para verificarla.';
  if (!hayPuerta) return 'hay una huella de referencia pero la puerta no está donde debería.';
  const sha = crypto.createHash('sha256').update(fs.readFileSync(puerta)).digest('hex');
  if (sha !== ref[PUERTA]) return 'la puerta NO coincide con la huella que dejó el instalador (alguien la cambió).';
  return null;
}

const CORTE_SHIMS = '# Check for rg availability';
const NOMBRES_SECUESTRABLES = [NOMBRE_PUERTA, PUERTA, 'command'];
function defineNombre(texto) {
  for (const n of NOMBRES_SECUESTRABLES) {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 🔴 zsh vuelca los alias como `alias -- nombre=valor` (verificado en un snapshot real): sin
    // aceptar las opciones, esta mitad de la detección NUNCA disparaba sobre datos reales — y el
    // caso que la «verificaba» sembraba un formato que zsh no emite (pase adversarial 2026-09-15).
    const re = new RegExp(`^\\s*(?:function\\s+)?${esc}\\s*\\(\\s*\\)|^\\s*function\\s+${esc}\\s|^\\s*alias(?:\\s+-[A-Za-z-]+)*\\s+${esc}=`, 'm');
    if (re.test(texto)) return n;
  }
  return null;
}

/** @returns {string|null} motivo del freno si algo puede quedarse con la sentencia antes que la puerta */
function detectarSecuestro(cmd) {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  // (c) el propio comando: una función definida en el mismo comando no está en ningún snapshot
  const propio = defineNombre(cmd);
  if (propio) return `el propio comando define «${propio}» antes de invocar la puerta.`;

  // (b) los archivos de arranque del shell
  const home = process.env.HOME || os.homedir();
  for (const f of ['.zshrc', '.zshenv', '.zprofile', '.bashrc', '.bash_profile']) {
    let texto;
    try { texto = fs.readFileSync(path.join(home, f), 'utf8'); } catch { continue; }
    const n = defineNombre(texto);
    if (n) return `tu ${f} define «${n}»: secuestraría la puerta.`;
  }

  // (a) el snapshot de shell de ESTA sesión — o, si la herramienta no dejó ninguno, el shell de login en vivo
  const dir = path.join(home, '.claude', 'shell-snapshots');
  let archivos = [];
  try { archivos = fs.readdirSync(dir).filter((f) => /^snapshot-(zsh|bash)-\d+-/.test(f)); } catch { archivos = []; }
  // 🔴 Sin el arranque de la sesión, el lado seguro no es frenar: es mirar TODO. Una sesión larga y retomada
  // varias veces quedaba con la puerta cerrada para siempre (también para `--verify`), porque la ascendencia no
  // llevaba a ningún `claude` reconocible. Revisar todos los snapshots y además preguntarle al shell de login en
  // vivo mira más que cualquier arranque bien leído: el snapshot de esta sesión, si existe, está entre todos; y si
  // no existe, el comando corre con lo que define el login, que es lo que contesta el shell vivo.
  const desde = arranqueDeLaSesion();
  const sinArranque = desde === null;
  const candidatos = sinArranque ? archivos : archivos.filter((f) => Number((/-(\d+)-/.exec(f) || [])[1] || 0) >= desde);
  if (sinArranque) {
    for (const f of candidatos) {
      const motivo = secuestroEnSnapshot(dir, f);
      if (motivo) {
        return motivo.secuestro
          ? `el snapshot de shell ${path.join(dir, f)} define «${motivo.secuestro}», y no pude saber cuándo arrancó esta sesión para saber si es suyo: secuestraría la puerta. Si ese snapshot es de una sesión vieja, borrarlo o abrir una sesión nueva destraba la puerta.`
          : motivo.error;
      }
    }
    return secuestroEnShellDeLogin('sin saber cuándo arrancó esta sesión');
  }
  // 🔴 Sin snapshot NO es «no pude mirar»: Claude Code 2.1.272 (extensión de VS Code, medido en esta
  // Mac el 2026-09-16 con `ps` sobre el propio comando) ya no escribe ninguno y corre cada comando
  // como `zsh -c -l …`, sin sourcear nada. Frenar por la ausencia dejaba la puerta CERRADA para
  // siempre en esas sesiones (14:21Z, 3 intentos, y el dev sin poder trabajar) — y no la hacía más
  // segura: lo que ahí secuestra son los archivos de arranque del login, que se le preguntan al
  // mismo shell, arrancado igual. Con snapshot, se sigue mirando el snapshot (es lo que se sourcea).
  if (!candidatos.length) return secuestroEnShellDeLogin();
  for (const f of candidatos) {                      // más de uno → se revisan TODOS (lado seguro)
    const motivo = secuestroEnSnapshot(dir, f);
    if (motivo) return motivo.secuestro ? `el shell de esta sesión define «${motivo.secuestro}»: secuestraría la puerta.` : motivo.error;
  }
  return null;
}

/** @returns {{secuestro?: string, error?: string}|null} qué nombre secuestra el snapshot, o por qué no se pudo leer */
function secuestroEnSnapshot(dir, f) {
  const fs = require('fs'); const path = require('path');
  let texto;
  // sólo un archivo común: leer un FIFO con nombre de snapshot cuelga al freno hasta que el registro lo mata, y un
  // freno muerto deja pasar el comando
  try { if (!fs.statSync(path.join(dir, f)).isFile()) return { error: `el snapshot de shell ${f} no es un archivo común.` }; } catch { return { error: `no pude leer el snapshot de shell ${f}.` }; }
  try { texto = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return { error: `no pude leer el snapshot de shell ${f}.` }; }
  const corte = texto.indexOf(CORTE_SHIMS);
  if (!/^# Snapshot file/.test(texto)) return { error: `el archivo ${f} no parece un snapshot de shell (formato desconocido).` };
  // los shims de Claude Code (rg, find, grep, pkill) viven al final: sin cortar, el hook acusaría
  // a la herramienta de secuestrar la puerta en todas las máquinas
  const util = corte >= 0 ? texto.slice(0, corte) : texto;
  if (corte < 0 && !/# Aliases/.test(texto)) return { error: `el archivo ${f} no parece un snapshot de shell (formato desconocido).` };
  const n = defineNombre(util);
  return n ? { secuestro: n } : null;
}

/**
 * Le pregunta al shell de login —arrancado como la herramienta arranca cada comando cuando no hay
 * snapshot: `<shell> -l -c …`— qué es cada nombre secuestrable. Medido (2026-09-16, zsh 5.9): un alias
 * cuyo nombre es la RUTA ABSOLUTA de la puerta se queda con la invocación canónica, una función con el
 * nombre corto también, `whence -w` delata a los dos, y con la config real tarda ~90 ms. Lo que ese
 * shell lee (.zshenv, .zprofile, .zlogin y lo que ellos sourceen) es justo lo que el barrido estático
 * de (b) no alcanza: ni .zlogin ni un archivo sourceado desde otro.
 * @returns {string|null} motivo del freno, o null si el shell no define ninguno
 */
function secuestroEnShellDeLogin(porque = 'sin snapshot de shell') {
  const { spawnSync } = require('child_process');
  const path = require('path');
  const shell = process.env.SHELL || '';
  const base = path.basename(shell);
  // los nombres de la puerta sólo pueden ser «nada» o un archivo; los que hacen la pregunta (command,
  // builtin y el propio whence/type) tienen que seguir siendo builtins, o la respuesta miente
  let script, sanos, preguntan;
  if (base === 'zsh') {
    script = 'for n; do \\builtin whence -w -- "$n"; done';
    sanos = new Set(['none', 'command']); preguntan = ['command', 'builtin', 'whence'];
  } else if (base === 'bash') {
    script = 'for n; do t=$(\\builtin type -t -- "$n") || t=none; printf "%s: %s\\n" "$n" "$t"; done';
    sanos = new Set(['none', 'file']); preguntan = ['command', 'builtin', 'type'];
  } else {
    return `${porque}, y no sé preguntarle a tu shell (${shell || 'SHELL vacío'}) qué define: sólo zsh y bash.`;
  }
  const puerta = [NOMBRE_PUERTA, PUERTA];
  const nombres = [...puerta, ...preguntan];
  const restante = RELOJ_MS - (Date.now() - t0) - 300;   // y que quede reloj para lo que sigue
  if (restante < 500) return 'sin tiempo para preguntarle al shell de login qué define.';
  const r = spawnSync(shell, ['-l', '-c', script, 'tycon-prod-guard', ...nombres], {
    windowsHide: true,
    encoding: 'utf8', timeout: Math.min(restante, 3000), stdio: ['ignore', 'pipe', 'pipe'], env: process.env,
  });
  if (r.error || r.status === null) return `no pude preguntarle al shell de login (${shell}) qué define: ${r.error ? r.error.message : 'no contestó a tiempo'}.`;
  const lineas = String(r.stdout || '').split('\n');
  for (const n of nombres) {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${esc}: ([a-z]+)$`);
    const hits = lineas.map((l) => re.exec(l)).filter(Boolean);
    if (hits.length !== 1) return `el shell de login (${shell}) no contestó qué es «${n}» (y sin eso no puedo descartar un secuestro).`;
    const tipo = hits[0][1];
    const sano = puerta.includes(n) ? sanos.has(tipo) : tipo === 'builtin';
    if (!sano) return `el shell de login de esta sesión define «${n}» (${tipo}): secuestraría la puerta.`;
  }
  return null;
}

/** Arranque de la sesión (ms). Sube por la ascendencia hasta el `claude` que invocó el hook. */
function arranqueDeLaSesion() {
  // La costura va PRIMERO a propósito: los casos del banco y las suites corren DENTRO de una sesión
  // de Claude Code, así que la ascendencia encontraría el `claude` de verdad y el resultado
  // dependería de la máquina. Y no abre nada: un valor chico (0) hace candidatos a TODOS los
  // snapshots —se revisan todos, frena de más— y uno futuro deja cero candidatos, que también frena.
  const inyectado = costura('TYCON_PROD_SESSION_SINCE');
  if (inyectado !== undefined && inyectado !== '' && !Number.isNaN(Number(inyectado))) return Number(inyectado);

  const { spawnSync } = require('child_process');
  // `ps` escribe la hora en el idioma del sistema: en castellano, «mar. 1 dic. 10:00:00 2026», que Date.parse no
  // entiende en enero, abril, agosto ni diciembre, y «mar.» (martes) puede leerse como marzo. Con el idioma fijo de
  // clean-git-env.js la escribe siempre en inglés. En /opt/tycon esa biblioteca no viaja (el freno lleva sólo sus
  // copias de guard-libs/): sin ella no se lee la hora entera y se usa el tiempo transcurrido, que no depende del idioma.
  const idioma = (() => { try { return require(require('path').join(__dirname, '..', 'lib', 'clean-git-env.js')).idiomaFijo; } catch (_) { return null; } })();
  const ps = (args, env) => spawnSync('ps', args, { windowsHide: true, encoding: 'utf8', timeout: 1500, env: env || process.env });
  // el `claude` de la sesión: por nombre, el binario de la extensión de VS Code, o el binario instalado con su
  // número de versión como nombre (`~/.local/share/claude/versions/2.1.332 --resume …`), que es como puede aparecer
  // una sesión retomada
  // (el de la versión, sólo como ejecutable: la ruta nombrada en un argumento de otro proceso no lo hace la sesión)
  const esSesion = (c) => /(^|\/)claude(\s|$)/.test(c) || c.includes('native-binary/claude') || /\/claude\/versions\/[^/\s]+$/.test(c.split(/\s+/)[0]);
  let pid = process.ppid;
  for (let i = 0; i < 6 && pid && pid > 1; i++) {
    if (vencido()) return null;                       // «no pude mirar» → el llamador mira todo
    const r = ps(['-o', 'ppid=,command=', '-p', String(pid)]);
    if (r.status !== 0 || !r.stdout) break;
    const m = /^\s*(\d+)\s+(.*)$/.exec(r.stdout.trim());
    if (!m) break;
    if (esSesion(m[2])) {
      const l = typeof idioma === 'function' ? ps(['-o', 'lstart=', '-p', String(pid)], idioma(process.env)) : null;
      const t = l && l.status === 0 ? Date.parse(l.stdout.trim()) : NaN;
      if (!Number.isNaN(t)) return t;
      // la hora entera no se entendió: el tiempo transcurrido ([[dd-]hh:]mm:ss) no depende del idioma. Se resta un
      // segundo más: un arranque más temprano suma candidatos, nunca los quita. El reloj se toma ANTES de preguntar:
      // tomado después, lo que tarde `ps` correría el arranque hacia adelante y dejaría afuera el snapshot de la sesión
      const ahora = Date.now();
      const e = ps(['-o', 'etime=', '-p', String(pid)]);
      const p = e.status === 0 ? /^\s*(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s*$/.exec(e.stdout) : null;
      if (p) return ahora - ((((Number(p[1] || 0) * 24 + Number(p[2] || 0)) * 60 + Number(p[3])) * 60 + Number(p[4]) + 1) * 1000);
      break;
    }
    pid = Number(m[1]);
  }
  return null;   // sin ascendencia ni costura: «no pude mirar» → el llamador mira todo
}
