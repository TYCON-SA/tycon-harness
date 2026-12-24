'use strict';
/**
 * bash-gate-loop-values.js — lo que puede valer la variable de un bucle en la ruta de un guion, para el freno de
 * escrituras por consola (A83, A222).
 *
 * `valoresDeLaVariable` da la ruta con cada palabra de las listas de los `for` de esa variable, leídas como el shell
 * (comillas, barras, comentario, llaves y rangos), y suma la ruta con un comodín en lugar de la variable cuando la
 * lista no alcanza: no se ve, no se lee entera, o algo le asigna a la variable en otro lado. Mirar la lista sola cuando
 * alcanza no barre la carpeta entera (una suite grande de al lado no frena de más); sumar el comodín cuando no alcanza
 * no pierde la carpeta que traía la lista.
 */
const path = require('path');
const { spawnSync } = require('child_process');
const { logHookError } = require('./bash-gate-net.js');
const { expandirLlaves } = require('./bash-gate-words.js');
const { VARIABLE_DEL_SHELL, heredocs, programaDelSistema, sedQueLee, tramos } = require('./bash-gate-targets.js');
const { ansiC, ansiC32, ansiCZsh, cortarEnNul, nombreDeComando, palabraDelShell, sinRedireccionesDeSalida, valorEnLecturas } = require('./bash-gate-expansions.js');

// una variable dentro de una ruta: `$f`, `${f}`
const VARIABLE_EN_RUTA = /\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/g;
// `in;{…}` es la lectura del freno que toma unas llaves como un bloque (`variantesConSeparador`): la lista es la misma
const FOR_CON_LISTA = /(?:^|[\s;&|(])for[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]+in(?:[ \t]+|;(?=\{))([^;\n]*?)[ \t]*(?:;|\n)[ \t\n]*do(?=[\s;])/g;

/**
 * Si la variable `nombre` puede tomar otro valor que los de la lista de su `for`: una asignación al comienzo de un
 * comando (`f=…`, `f+=…`, `IFS= read -r f`) o pegada a una cuenta (`${x:f=1}`, `x=f=1`), `${f:=…}`, `((f++))`,
 * `$[f=1]`, un comando que la carga o la borra con su nombre entre los operandos (`read`, `mapfile`, `getopts`,
 * `select`, `declare`, `local`, `export`, `let`, `unset`, `printf -v f`, `wait -p f`) o con el nombre en otra variable
 * (`read "$n"`), otro bucle sobre ella (`for f;`, `for f (…)` de zsh), `exec {f}<…`, o un `eval`/`source`/`trap`/`.`
 * desde el primer `for`, que puede hacer cualquier cosa. Mirar sólo eso, y no cualquier aparición del nombre, evita
 * barrer la carpeta por un `echo "f=$f"` o un `export NODE_ENV=test`. El cuerpo de un heredoc no es comando.
 */
const ASIGNACION_PEGADA = /(?<=[,[:=])\\?([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]\s]*\])?\+?=(?!=)/g;
// \`i==1\` dentro de \`((…))\` compara, no asigna
const ASIGNACION_AL_COMIENZO = /^\\?([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]]*\])?\+?=(?!=)/;
// `exec {f}<archivo` guarda en f el número del descriptor; `for f (…)` y `foreach f (…)` son bucles de zsh, y `for f;`
// recorre los argumentos
const DESCRIPTOR_EN_VARIABLE = /\{([A-Za-z_][A-Za-z0-9_]*)\}[<>]/g;
const FOR_DE_ZSH = /(?:^|[\s;&|(])(?:for|foreach)[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*\(/g;
const FOR_SIN_LISTA = /(?:^|[\s;&|(])for[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*(?:;|\n|[ \t]do(?=[\s;]))/g;
const ASIGNA_POR_DEFECTO = /\$\{([A-Za-z_][A-Za-z0-9_]*):{0,2}=/g;
const CORRE_TEXTO = /(?:^|[\n;&|(`{!)]|\b(?:do|then|else|elif|while|until|if|time)\b)[ \t]*(?:eval|source|trap|\.)(?=[ \t]+[^\s;&|)])/;
const PALABRAS_DE_CONTROL = new Set(['do', 'then', 'else', 'elif', 'while', 'until', 'if', 'time', '!', 'builtin', 'command', 'exec', 'nohup']);
// `unset f` la deja vacía, no la apunta a otro lado; `${f:=…}` después ya se ve aparte
const CARGAN_POR_OPERANDO = new Set(['read', 'mapfile', 'readarray', 'getopts', 'select']);
const DECLARAN = new Set(['declare', 'typeset', 'local', 'export', 'readonly']);
// una referencia entera a otra variable (`$n`, `"${n}"`): el nombre que carga puede ser cualquiera
const SOLO_UNA_VARIABLE = /^["']?\$\{?[A-Za-z_][A-Za-z0-9_]*\}?["']?$/;
// lo de adentro de cada `((…))` y `$[…]` (también `$((…))`)
function cuentasDe(texto) {
  const out = [];
  for (const [abre, cierra] of [['((', '))'], ['$[', ']']]) {
    let i = texto.indexOf(abre);
    while (i !== -1) {
      const fin = texto.indexOf(cierra, i + abre.length);
      if (fin === -1) { out.push(texto.slice(i + abre.length)); break; }
      out.push(texto.slice(i + abre.length, fin));
      i = texto.indexOf(abre, fin + cierra.length);
    }
  }
  return out;
}
// la cuenta asigna a la variable: `f=1`, `f+=i`, `f<<=1`, `f++`, `--f` (no `n+=f` ni `x=f*2`)
const ASIGNA_EN_CUENTA = /(?<![\w$])([A-Za-z_][A-Za-z0-9_]*)[ \t]*(?:\+\+|--|(?:[-+*/%&|^]|<<|>>)?=(?!=))|(?:\+\+|--)[ \t]*([A-Za-z_][A-Za-z0-9_]*)/g;
const cuentaQueAsigna = (cuenta, nombre) => [...cuenta.matchAll(ASIGNA_EN_CUENTA)].some((m) => (m[1] || m[2]) === nombre);
// el texto con lo de adentro de las comillas en blanco (mismo largo), salvo una variable o un nombre solos (`"$n"`,
// `"f"`): un `source` o un `&i=` dentro de un mensaje o de una dirección no son comandos
function sinTextoCitado(texto) {
  return texto.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (m) => (/^["']\$?\{?[A-Za-z_][A-Za-z0-9_]*\}?["']$/.test(m) ? m : m[0] + ' '.repeat(m.length - 2) + m[m.length - 1]));
}
// el comando de un tramo: sus palabras sin las de control ni las asignaciones del comienzo, y esas asignaciones
function comandoDelTramo(tramo) {
  const ws = partirComoElShell(tramo);
  let i = 0;
  while (i < ws.length && PALABRAS_DE_CONTROL.has(ws[i].leida)) i++;
  const asignadas = [];
  for (let m; i < ws.length && (m = ASIGNACION_AL_COMIENZO.exec(ws[i].cruda)); i++) asignadas.push(m[1]);
  return { asignadas, programa: i < ws.length ? ws[i].leida : '', operandos: ws.slice(i + 1) };
}
function cargaLaVariable(programa, operandos, nombre) {
  // hasta una redirección o una sustitución: lo que sigue no son nombres
  const corte = operandos.findIndex((w) => /^\d*[<>]|\$\(|`/.test(w.cruda));
  const ops = corte === -1 ? operandos : operandos.slice(0, corte);
  if (programa === 'printf' || programa === 'wait') {
    const letra = programa === 'printf' ? 'v' : 'p';
    // `printf -v f`, `printf -vf`, `printf -v "$n"`, `wait -p f`
    for (let k = 0; k < ops.length; k++) {
      const w = ops[k];
      const p = w.leida.startsWith('-') ? w.leida.indexOf(letra, 1) : -1;
      if (p === -1 || !/^-[A-Za-z]*$/.test(w.leida.slice(0, p))) continue;
      const pegada = w.leida.slice(p + 1);
      const sig = pegada ? { cruda: w.cruda.slice(w.cruda.indexOf(letra, 1) + 1), leida: pegada } : ops[k + 1] || { cruda: '', leida: '' };
      if (SOLO_UNA_VARIABLE.test(sig.cruda) || sig.leida === nombre) return true;
    }
    return false;
  }
  if (programa === 'let') return ops.some((w) => cuentaQueAsigna(w.leida, nombre));
  if (CARGAN_POR_OPERANDO.has(programa)) {
    // el valor de una opción (`read -p "$msg"`, `-d`, `-t`, `-n`, `-u`, `-i`) no es un nombre
    const conValor = programa === 'read' ? /^-[A-Za-z]*[pdtnNui]$/ : programa === 'mapfile' || programa === 'readarray' ? /^-[A-Za-z]*[dnOsuCc]$/ : null;
    return ops.some((w, k) => !w.cruda.startsWith('-') && !(conValor && k > 0 && conValor.test(ops[k - 1].leida)) && (SOLO_UNA_VARIABLE.test(w.cruda) || w.leida === nombre));
  }
  if (DECLARAN.has(programa)) {
    // sólo con un valor (`local f=x`, `export f=$(…)`): `local f` o `export f` solos no le cambian lo que vale
    return ops.some((w) => {
      if (w.cruda.startsWith('-') || !w.cruda.includes('=')) return false;
      const antes = w.cruda.split('=')[0];
      return SOLO_UNA_VARIABLE.test(antes) || w.leida.split('=')[0].replace(/\[.*$/, '') === nombre;
    });
  }
  return false;
}
let memoDelComando = null;
const memoDeVariables = new Map();
function variableQueCambia(cmd, nombre, fors) {
  const texto = String(cmd);
  if (memoDelComando !== texto) { memoDelComando = texto; memoDeVariables.clear(); }
  const llave = `${nombre}\0${fors.map((m) => m.index).join(',')}`;
  if (!memoDeVariables.has(llave)) memoDeVariables.set(llave, cambiaLaVariable(texto, nombre, fors));
  return memoDeVariables.get(llave);
}
function cambiaLaVariable(texto, nombre, fors) {
  let resto = texto;
  // los blanqueos guardan los largos, así que la posición del primer `for` sigue siendo la misma
  const blanco = (x) => ' '.repeat(x.length);
  for (const h of heredocs(texto)) if (h.body) resto = resto.replace(h.body, () => blanco(h.body));
  for (const m of fors) resto = resto.slice(0, m.index) + blanco(m[0]) + resto.slice(m.index + m[0].length);
  resto = sinTextoCitado(resto);
  const desdeElFor = resto.slice(Math.min(...fors.map((m) => m.index)));
  if (CORRE_TEXTO.test(desdeElFor)) return true;
  for (const re of [ASIGNACION_PEGADA, ASIGNA_POR_DEFECTO, DESCRIPTOR_EN_VARIABLE, FOR_DE_ZSH, FOR_SIN_LISTA]) {
    if ([...resto.matchAll(re)].some((m) => m[1] === nombre)) return true;
  }
  if (cuentasDe(resto).some((c) => cuentaQueAsigna(c, nombre))) return true;
  for (const tramo of resto.split(/[\n;&|(){}`]/)) {
    const { asignadas, programa, operandos } = comandoDelTramo(tramo);
    if (asignadas.includes(nombre) || cargaLaVariable(programa, operandos, nombre)) return true;
  }
  return false;
}

/**
 * Las palabras de la lista de un `for`, tal como las ve el shell: sin comillas ni barras y con las llaves expandidas
 * (`{s1,s2}`, `{1..3}`, `{a..c}`). `completa` es falso si alguna no se puede leer tal cual (con `$` o comillas
 * invertidas, más llaves de las que se expanden): ésas quedan afuera y la variable suma el comodín.
 */
const RANGO = /\{(-?\d{1,6}|[A-Za-z])\.\.(-?\d{1,6}|[A-Za-z])(?:\.\.(-?\d{1,6}))?\}/;
const TOPE_DE_LA_LISTA = 200;
function expandirRangos(w) {
  let out = [w];
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    const sig = [];
    let cambio = false;
    for (const x of out) {
      const m = RANGO.exec(x);
      if (!m) { sig.push(x); continue; }
      const letras = !/\d/.test(m[1]);
      if (letras !== !/\d/.test(m[2])) return null;
      // `{01..10}` rellena con ceros al ancho del más largo
      const ancho = !letras && (/^-?0\d/.test(m[1]) || /^-?0\d/.test(m[2])) ? Math.max(m[1].length, m[2].length) : 0;
      const numero = (n) => (n < 0 ? `-${String(-n).padStart(ancho - 1, '0')}` : String(n).padStart(ancho, '0'));
      const a = letras ? m[1].charCodeAt(0) : Number(m[1]);
      const b = letras ? m[2].charCodeAt(0) : Number(m[2]);
      const paso = Math.abs(Number(m[3] || 1)) || 1;
      if (Math.abs(b - a) / paso >= TOPE_DE_LA_LISTA) return null;
      cambio = true;
      for (let n = a; a <= b ? n <= b : n >= b; n += a <= b ? paso : -paso) {
        sig.push(x.slice(0, m.index) + (letras ? String.fromCharCode(n) : numero(n)) + x.slice(m.index + m[0].length));
      }
    }
    if (sig.length > TOPE_DE_LA_LISTA) return null;
    out = sig;
    if (!cambio) return out;
  }
  return out.some((x) => RANGO.test(x)) ? null : out;
}
// las palabras de un texto como las parte el shell, cada una tal cual y leída (sin comillas ni barras); un `#` al
// comienzo de una palabra empieza un comentario
function partirComoElShell(texto) {
  const out = [];
  let cruda = null;
  let leida = '';
  const cerrar = () => { if (cruda !== null) out.push({ cruda, leida }); cruda = null; leida = ''; };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (/\s/.test(c)) { cerrar(); continue; }
    if (cruda === null) { if (c === '#') break; cruda = ''; }
    if (c === '\\' && i + 1 < texto.length) { cruda += c + texto[i + 1]; leida += texto[++i]; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < texto.length && texto[j] !== c) { if (c === '"' && texto[j] === '\\') j++; j++; }
      const adentro = texto.slice(i + 1, j);
      cruda += texto.slice(i, j + 1);
      leida += c === '"' ? adentro.replace(/\\(.)/g, (m, x) => x) : adentro;
      i = j;
      continue;
    }
    cruda += c;
    leida += c;
  }
  cerrar();
  return out;
}
function palabrasDeLaLista(texto) {
  const out = [];
  let completa = true;
  for (const { cruda, leida } of partirComoElShell(texto)) {
    if (/[$`]/.test(cruda)) { completa = false; continue; }
    const rangos = expandirRangos(leida);
    const llaves = rangos ? rangos.map((y) => expandirLlaves(y)) : null;
    // expandirLlaves corta en 32: con 32 pudo quedar algo afuera
    if (!llaves || llaves.some((x) => x.length >= 32 || x.some((y) => /[{}]/.test(y)))) { completa = false; continue; }
    const x = llaves.flat();
    out.push(...x);
  }
  if (out.length > TOPE_DE_LA_LISTA) return { palabras: [], completa: false };
  return { palabras: out, completa: completa && out.length > 0 };
}

/**
 * Lo que puede valer la variable de un guion en una ruta (`t/$f.test.js`): la ruta con cada palabra de las listas de
 * sus `for` que se leen, y además la ruta con un comodín en lugar de la variable cuando la lista no alcanza (no se ve
 * o no se lee entera: un `while read`, `$(…)`, varias variables, un `${f%x}`) o la variable cambia en otro lado.
 * Las comillas del medio (`t/"$f"`) no cuentan.
 */
function valoresDeLaVariable(cmd, valor) {
  const v = String(valor).replace(/["']/g, '');
  const usadas = [...v.matchAll(VARIABLE_EN_RUTA)].map((m) => m[0]);
  const nombre = usadas.length === 1 ? (/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(usadas[0]) || [])[1] : null;
  const out = [];
  let alcanza = false;
  if (nombre) {
    const fors = [...String(cmd).matchAll(FOR_CON_LISTA)].filter((m) => m[1] === nombre);
    const listas = fors.map((m) => palabrasDeLaLista(m[2]));
    for (const w of [...new Set(listas.flatMap((l) => l.palabras))]) out.push(v.replace(usadas[0], w));
    alcanza = fors.length > 0 && listas.every((l) => l.completa) && !variableQueCambia(cmd, nombre, fors);
  }
  if (!alcanza) {
    const conComodin = v.replace(VARIABLE_EN_RUTA, '*');
    if (/[^*]/.test(conComodin)) out.push(conComodin);
  }
  return out;
}

/**
 * Los valores asignados a cada variable en el comando (`A='x'`, `export A=x`, `local A="x"`), todos los que tenga. En
 * `porLectura`, lo mismo para cada lectura del shell (`valorEnLecturas`): un valor por asignación, para armar el cuerpo
 * de un shell anidado con la misma lectura en todas sus variables.
 */
function asignacionesDe(cmd) {
  // la palabra entera del shell, leída del texto: `palabras` parte `c='a b'` en `c=` y `a b`
  const m = new Map();
  const porLectura = { bash: new Map(), bash32: new Map(), zsh: new Map(), 'zsh-arg': new Map() };
  m.porLectura = porLectura;
  for (const tramo of tramos(String(cmd))) {
    for (const a of String(tramo).matchAll(/(?:^|[\s(])(?:(?:export|local|declare|readonly|typeset)\s+(?:-\w+\s+)*)?([A-Za-z_]\w*)=((?:'[^']*'|"(?:\\.|[^"\\])*"|\$'(?:\\.|[^'\\])*'|\\.|[^\s'"\\;&|()])*)/g)) {
      // `$'…'` con sus escapes (palabraDelShell no lee el citado ANSI-C y dejaría el `$` delante)
      const v = /^\$'((?:\\.|[^'\\])*)'$/.exec(a[2]);
      // (un NUL: bash corta el valor ahí; zsh lo guarda entero, con sus escapes: un `<<<` lo deja así y `xargs -0` parte
      // en él, y una palabra o lo que exporta lo corta en el NUL. bash 3.2 deja `\u` y `\U` tal cual. Todas, la de bash
      // al final, que es la que rige)
      const valores = v ? [...new Set([ansiCZsh(v[1]), cortarEnNul(ansiCZsh(v[1])), cortarEnNul(ansiC32(v[1])), cortarEnNul(ansiC(v[1]))])] : [palabraDelShell(a[2])];
      m.set(a[1], [...(m.get(a[1]) || []), ...valores]);
      const cada = v ? valorEnLecturas(v[1]) : null;
      for (const [l, lm] of Object.entries(porLectura)) lm.set(a[1], [...(lm.get(a[1]) || []), cada ? cada[l] : valores[0]]);
    }
  }
  return m;
}

/**
 * La lista con cada texto sólo en su primera y su última aparición, en orden. Alcanza para lo que miran las reglas de
 * orden (si algo viene antes o después de otra cosa): A viene antes que B en alguna aparición si y sólo si la primera de
 * A está antes que la última de B. Un guion que usa cientos de veces cientos de valores deja así una lista chica. Un
 * texto con un `cd` (o `pushd`, `popd`) queda todas las veces: la regla que encadena los `cd` cuenta cuántos corren
 * (tres `eval 'cd ..'` suben tres carpetas).
 */
const MUEVE_LA_CARPETA = /(?:^|[\s;&|({`])(?:cd|pushd|popd)(?=[\s;&|)}`]|$)/;
function primeraYUltima(lista) {
  const ultima = new Map();
  lista.forEach((x, i) => ultima.set(x, i));
  const vista = new Set();
  return lista.filter((x, i) => (MUEVE_LA_CARPETA.test(String(x)) || (vista.has(x) ? ultima.get(x) === i : (vista.add(x), true))));
}

// ¿La palabra k está en el lugar del programa? (En Windows, donde no hay bit de ejecución, así se sabe que `./x.js` corre.)
// Delante sólo van asignaciones, envoltorios (env, exec, nohup, time, command, nice, sudo, con sus opciones), palabras
// de bloque (`if`, `do`, `!`…), timeout con su plazo, el valor de una opción corta (`env -u VAR`), o lo que termina
// en un `&` suelto o en el `)` de un brazo de case: `sleep 1 & ./x.js`, `a) ./x.js` (T-1107).
function enElLugarDelPrograma(words, k) {
  let desde = 0;
  for (let j = 0; j < k; j++) if (words[j] === '&' || /\)$/.test(words[j])) desde = j + 1;
  return words.slice(desde, k).every((w, j, antes) => /^[A-Za-z_]\w*=/.test(w) || /^-[A-Za-z]$/.test(antes[j - 1] || '')
    || /^(?:env|exec|nohup|time|timeout|command|nice|sudo|if|then|else|elif|do|while|until|!|-\w+|\d+[smhd]?)$/.test(w));
}

// Si el sistema no informa el bit de ejecución (Windows). Una prueba lo prende para ver ese caso en otra máquina.
const PLATAFORMA = { sinBit: process.platform === 'win32' };

/**
 * El modo con que git tiene a `real` (`100755`, `100644`): el bit de ejecución que Windows no informa. null si git no lo
 * tiene o no contesta. Se lista su carpeta una vez por comando (`memo`), sin correr nada que configure esa copia.
 */
function modoEnGit(real, memo) {
  const dir = path.dirname(real);
  if (!memo.has(dir)) {
    const modos = new Map();
    memo.set(dir, modos);
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k];
    const r = spawnSync('git', ['-C', dir, '-c', 'core.fsmonitor=false', 'ls-files', '-s', '-z', '--', ':(glob)*'],
      { windowsHide: true, encoding: 'utf8', timeout: 3000, maxBuffer: 64 * 1024 * 1024, env });
    if (r.status === 0) for (const m of r.stdout.matchAll(/(\d{6}) [^\t\0]*\t([^\0]+)\0/g)) modos.set(m[2], m[1]);
  }
  return memo.get(dir).get(path.basename(real)) || null;
}

// las órdenes de git que no corren los archivos que nombran
const GIT_SOLO_NOMBRA = /^(?:add|blame|cat-file|check-ignore|checkout|commit|diff|grep|hash-object|log|ls-files|ls-tree|merge-base|mv|reset|restore|rev-list|rev-parse|rm|show|stash|status|switch|update-index)$/;
// las opciones de node que no corren un programa escrito en la línea ni cargan otro
const NODE_SIN_PROGRAMA = /^-c$|^--(?:check|test|test-(?:only|force-exit)|test-reporter=(?:dot|spec|tap|junit|lcov)|test-(?:name-pattern|skip-pattern|timeout|concurrency|shard|isolation)=.*)$/;
// una asignación suelta que cambia qué programa corre otro, o de dónde lee su configuración (`GIT_PAGER=…`, `HOME=…`)
const VARIABLE_QUE_CORRE = /^(?:git|gh|node|python|bash|xdg|lc)_|^(?:home|userprofile|shell|prompt_command|ps4)$|pager|editor|visual|browser|askpass|ssh/i;
// lo que puede correr algo aunque vaya entre comillas simples: una cuenta del shell evalúa el texto de una variable
const CORRE_ADENTRO = /\$\(|`/;
const EN_CARPETA_DE_PROGRAMAS = /(?:^|[\\/=])s?bin(?:[\\/]|$)/i;
// un destino que puede ser un gancho: una carpeta terminada en `hooks`, o un archivo sin extensión ahí adentro
// (`scripts/hooks/x.js` es un guion más)
const ES_UN_GANCHO = /hooks(?:\/[^./]*)?\/?$/i;
const puedeSerUnGancho = (f) => f.split(/\s+/).some((x) => ES_UN_GANCHO.test(path.posix.normalize(require('./path-resolver.js').slashPath(x))));
// con un `cd`, lo que se escribe después ya no nombra la carpeta; uno que no se ve entero puede ser cualquiera de las que
// el comando nombra
const CARPETA_DE_GANCHOS = /hooks[\\/.]*(?=["'`\s;&|)}]|$)/i;
// `awk` corre o escribe algo con `system`, una tubería, `getline`, una salida de `print` o lo que carga con `@`
const awkHaceAlgo = (p) => /system|getline|@|\\\n|\|/.test(p.replace(/\|\|/g, ' ')) || (p.includes('print') && p.includes('>', p.indexOf('print')));
/** Las palabras sin las de bloque de adelante (`do`, `then`, `{`, `!`…): corre lo que sigue. */
function sinBloque(w) {
  let n = 0;
  while (w.length > n + 1 && w[n].literal && !w[n].citada && /^(?:do|then|else|elif|if|while|until|!|\{)$/.test(w[n].texto)) n++;
  return w.slice(n);
}
/** ¿El comando define una función (`f() …`, `function f …`), fuera de las comillas? */
function defineUnaFuncion(comando) {
  const cmd = comando.replace(/\\\n/g, '');
  const es = require('./bash-gate-words.js').posicionesDeComando(cmd);
  return [...cmd.matchAll(/\(\s*\)|(?<![\w./-])function\s+\w/g)].some((m) => es[m.index]);
}
/** Las palabras sin el reloj de adelante (`time`, `timeout 600`): corre lo que sigue. */
function sinReloj(w) {
  const n = !w[0] || !w[0].literal ? 0 : w[0].texto === 'time' ? 1 : w[0].texto === 'timeout' && w[1] && /^\d+[smh]?$/.test(w[1].texto) ? 2 : 0;
  return w.length > n ? w.slice(n) : w;
}
// los ganchos y la configuración de git, y una carpeta de programas como destino de una salida
const CAMBIA_LO_QUE_CORRE = /githooks|hookspath|--git-(?:path|dir|common-dir)|husky|\.git(?:$|[^\w-]|config|attributes)|\bgit[\\/]config|>[>|]?\s*["']?[^\s;&|]*[\\/]s?bin[\\/]/i;

// `node -e` se acepta sólo con estas palabras, o nombres de una letra: leen un archivo y lo muestran
const NODE_QUE_LEE = new Set(['const', 'let', 'console', 'log', 'require', 'readFileSync', 'existsSync', 'statSync', 'size', 'length', 'split', 'trim', 'slice', 'JSON', 'parse', 'stringify', 'filter', 'map', 'join', 'includes']);
/**
 * Un programa de `node -e` que sólo lee: sin barras, plantillas ni un acceso por un nombre que no se ve (`s[k]`,
 * `s['constructor']`, `{'constructor':c}`: con él, un texto corre como programa). Una `$f` del shell va entre comillas.
 */
function nodeQueLee(codigo) {
  if (/[^\x20-\x7e\n]|[\\`]/.test(codigo)) return false;
  const sinTextos = codigo.replace(/require\((["'])(?:node:)?fs\1\)\.(?=\w)/g, '').replace(/"[^"\n]*"|'[^'\n]*'/g, '\x01');
  return !/["'/]|\brequire\b|\[(?!\d+\])|[{,]\s*\x01\s*:/.test(sinTextos) && (sinTextos.match(/[A-Za-z_$][\w$]*/g) || []).every((p) => /^[a-z]$/i.test(p) || NODE_QUE_LEE.has(p));
}

const PYTHON_TEXTO = /#[^\n]*|([A-Za-z]{0,2})(?:"""(?:\\[\s\S]|[^\\])*?"""|'''(?:\\[\s\S]|[^\\])*?'''|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')/g;
const PYTHON_CORRE = /\b(?:eval|exec|compile|getattr|setattr|globals|locals|vars|breakpoint|help|input|codecs|modules|from|as|global|nonlocal|class|lambda|with)\b|__/;
/**
 * Un python por la entrada que sólo cambia el texto de los archivos que recibe: importa `sys`, `re` o `json`, de `sys` usa
 * sólo `argv`, y todo lo que abre es una variable que vale un argumento y no se usa para otra cosa. Así, lo que escribe
 * está a la vista en las palabras del comando. Se mira sin sus textos; uno con `f"…"` corre lo de adentro, y no vale.
 */
function pythonSobreSusArgumentos(texto) {
  let conFormato = false;
  const s = texto.replace(PYTHON_TEXTO, (m, prefijo) => {
    if (/[ft]/i.test(prefijo || '')) conFormato = true;
    return m.startsWith('#') ? '' : '0';
  });
  if (conFormato || /[^\x20-\x7e\n\t]|["'\\]/.test(s) || PYTHON_CORRE.test(s)) return false;
  const IMPORTA = /^import (?:sys|re|json)(?:, ?(?:sys|re|json))*$/gm;
  if ((s.match(/\bimport\b/g) || []).length !== (s.match(IMPORTA) || []).length) return false;
  const rutas = new Set();
  const resto = s.replace(IMPORTA, '').replace(/^(\w+(?:, ?\w+)*) ?= ?(sys\.argv\[\d\](?:, ?sys\.argv\[\d\])*)$/gm, (m, nombres, valores) => {
    if (nombres.split(',').length !== valores.split(',').length) return m;
    for (const n of nombres.split(',')) rutas.add(n.trim());
    return '';
  });
  if (/\bsys\b/.test(resto)) return false;
  const sinAbrir = resto.replace(/(?<![\w.])open\((\w+)(?=[,)])/g, (m, n) => (rutas.has(n) ? '(0' : m));
  return !/\bopen\b/.test(sinAbrir) && (sinAbrir.match(/[A-Za-z_]\w*/g) || []).every((p) => !rutas.has(p));
}

/**
 * ¿El comando está escrito de una forma que todos los lectores del freno siguen como bash? Una comilla que uno cierra
 * donde bash no, esconde el resto del comando adentro de un texto. No se aceptan: `$'…'` y `$"…"`, una barra delante de
 * algo que no sea un nombre, un comentario con comillas o redirecciones, un `<<X` adentro de un texto si hay un renglón
 * con esa X sola (otro lector lo toma por un heredoc), comillas o espacios adentro de `${…}`, comillas adentro de
 * comillas invertidas, un `#` pegado a un `)`, unas llaves que pueden dar una opción (`{-O,x}`, `--out{a,b}`), ni algo
 * sin cerrar. Y los dos lectores tienen que coincidir en dónde cierra cada `$(…)`.
 */
function seLeeComoBash(cmd) {
  const t = String(cmd);
  const renglones = new Set(t.split('\n').map((x) => x.trim()));
  const pareceHeredoc = (x) => [...x.matchAll(/<<-?[ \t]*['"]?(\w+)/g)].some((m) => renglones.has(m[1]));
  // (releer cada `$(…)` crece con el cuadrado: con muchos, no se acepta)
  if (t.split('(').length > 100) return false;
  const { tramos: leer } = require('./marker-command.js');
  const cierraIgual = (abre) => leer(`$${t.slice(abre)}`, 'bash').subs[0] === t.slice(abre + 1, i);
  let i = 0;
  // avanza hasta `fin` (`)` de un `$(…)`, o el final del texto); false si encuentra algo que no se acepta
  const codigo = (fin, hondo) => {
    const cuerpos = [];
    let nuevaPalabra = true;
    let desde = i;
    if (hondo > 4) return false;
    for (; i < t.length; i++) {
      const c = t[i];
      const inicio = nuevaPalabra;
      if (inicio) desde = i;
      nuevaPalabra = /[\s;&|()]/.test(c);
      if (c === fin) return true;
      if (c === '\n') {
        for (const h of cuerpos.splice(0)) {
          const cierre = new RegExp(`^${h.tabs ? '\\t*' : ''}${h.marca}$`, 'm');
          const m = cierre.exec(t.slice(i + 1));
          const cuerpo = m ? t.slice(i + 1, i + 1 + m.index) : '';
          if (!m || pareceHeredoc(cuerpo) || cuerpo.split('\n').some((x) => x.trim() === h.marca)) return false;
          i += m.index + m[0].length;
        }
      } else if (c === '#' && inicio) {
        const m = /^[^\n]*/.exec(t.slice(i))[0];
        if (/['"`\\()<>]/.test(m)) return false;
        i += m.length - 1;
      } else if (c === '\\') {
        if (!/[\n\w./ -]/.test(t[i + 1] || '')) return false;
        i++;
        if (t[i] === '\n') nuevaPalabra = inicio;
      } else if (c === "'") {
        const j = t.indexOf("'", i + 1);
        if (j < 0 || pareceHeredoc(t.slice(i, j))) return false;
        i = j;
      } else if (c === '"') { if (!comillas(hondo)) return false;
      } else if (c === '`') { if (!invertida()) return false;
      } else if (c === '$' && /['"]/.test(t[i + 1] || '')) return false;
      else if (c === '$' && t[i + 1] === '{') { if (!llaves()) return false;
      } else if (c === '(') { const abre = i++; if (!codigo(')', hondo + 1) || !cierraIgual(abre) || t[i + 1] === '#') return false; nuevaPalabra = !/[$<>]/.test(t[abre - 1] || '');
      } else if (c === '{') { if (/^\{[^\s}]*(?:,|\.\.|['"])/.test(t.slice(i)) && !t.slice(desde, i).includes('/')) return false;
      } else if (c === ')') return false;
      else if (c === '<' && t[i + 1] === '<') {
        const m = /^<<(-?)[ \t]*(['"]?)([A-Za-z_]\w*)\2(?=[\s;&|)]|$)/.exec(t.slice(i));
        if (!m) return false;
        cuerpos.push({ tabs: m[1], marca: m[3] });
        i += m[0].length - 1;
      }
    }
    return !fin && !cuerpos.length;
  };
  const llaves = () => { const m = /^\$\{[^}'"`\\$\s;&|()<>]*\}/.exec(t.slice(i)); if (m) i += m[0].length - 1; return Boolean(m); };
  const invertida = () => { const m = /^`[^`'"\\#<]*`/.exec(t.slice(i)); if (m) i += m[0].length - 1; return Boolean(m); };
  const comillas = (hondo) => {
    // lo de afuera de los `$(…)`: un heredoc que va adentro es de verdad, y ya lo recorre `codigo`
    let afuera = '';
    for (i++; i < t.length; i++) {
      const c = t[i];
      if (c === '"') return !pareceHeredoc(afuera);
      afuera += c;
      if (c === '\\') { i++;
      } else if (c === '`') { if (!invertida()) return false;
      } else if (c === '$' && t[i + 1] === '{') { if (!llaves()) return false;
      } else if (c === '$' && t[i + 1] === '(') { const abre = ++i; i++; if (!codigo(')', hondo + 1) || !cierraIgual(abre)) return false;
      }
    }
    return false;
  };
  return codigo('', 0);
}

// una salida con uno de estos finales no es un programa, aunque el resto de su nombre no se vea
const ES_UN_DATO = /\.(?:txt|log|out|err|md|json|jsonl|csv|tsv|tap|xml|ya?ml|html|patch|diff)$/;
const REDIRECCION = /(?:(?<![^\s])\d+|&)?(?<!\\)>>?(?!\()[|&]?[ \t]*((?:\$\([^()]*\)|'[^']*'|"[^"]*"|[^\s'"|;&<>]+)*)/g;
const SALIDA_DE_SORT = /^-(?!-)\w*?o|^--o[a-z]*=?/;
// estas órdenes de git escriben un archivo con `--output`
const GIT_CON_SALIDA = /^(?:diff|log|show|stash)$/;
// un `$(…)` que sólo da un commit: no puede dar una opción
const DA_UN_COMMIT = /\$\(git (?:-C [\w./~-]+ )?(?:merge-base [^()`;&|<>]*|rev-parse (?:--(?:short|verify|abbrev-ref) )*[\w./~^@-]*)\)/g;
// las opciones de git que no toman la palabra que sigue: detrás de ellas, un `--` corta las opciones
const SIN_VALOR = /^(?:[^-].*|--(?:stat|name-only|name-status|numstat|shortstat|cached|staged|oneline|quiet|exit-code|no-color|check|no-ext-diff|follow|all|summary|reverse|raw|patch)|-[pqw]|-\d+)$/;
/** Las palabras de un `git diff`, `log`, `show` o `stash` que no se ven enteras y pueden valer una opción. */
function opcionesOcultas(palabras) {
  const orden = palabras.findIndex((x) => GIT_CON_SALIDA.test(x.texto));
  if (orden === -1) return [];
  const corte = palabras.findIndex((x, k) => k > orden && x.texto === '--' && SIN_VALOR.test(palabras[k - 1].texto));
  return (corte === -1 ? palabras : palabras.slice(0, corte)).filter((x) => !x.literal);
}

/**
 * ¿El comando puede dejar escrito un programa que después corre? Con lo que vale cada variable que él asigna, ninguna
 * salida cae en una carpeta de programas ni en los ganchos de git, y ninguna palabra de git da `--output`.
 * Tampoco corre con `node` un archivo que él mismo deja: lo que se leyó de ese guion no es lo que corre. Se mira el
 * comando entero, también lo de adentro de `$(…)`: si corre un guion, todo lo que escribe (una salida, `tee`, `cp`, `mv`,
 * `git mv`, `uniq A B`, `sort -o`, python sobre sus argumentos) tiene que tener un nombre que se vea y que no sea el del
 * guion. Una variable que el comando asigna vale lo que le asigna; con otra cosa adentro el nombre no se
 * ve, y sólo vale si termina como un dato (`> $J/x.log`). Un módulo que el guion carga queda como donde el bit se ve.
 */
function correLoQueEscribe(cmd) {
  const mc = require('./marker-command.js');
  const { posicionesDeComando } = require('./bash-gate-words.js');
  const guiones = [];
  const destinos = [];
  const opciones = [];
  const entra = [];
  const valores = new Map();
  const mirar = (crudo, hondo) => {
    const texto = crudo.replace(DA_UN_COMMIT, 'abc1234');
    const es = posicionesDeComando(texto);
    for (const m of texto.matchAll(REDIRECCION)) {
      if (es[m.index] && !/>&[ \t]*(?:\d+|-)$/.test(m[0])) destinos.push(/\\|\$['"]/.test(m[1]) || !m[1] ? '\0' : m[1].replace(/["']/g, ''));
    }
    const { tramos: lista, subs } = mc.tramos(sinRedireccionesDeSalida(texto), 'bash');
    // (un `$(…)` sin comillas puede dar varias palabras, con cualquier nombre)
    const visto = (x) => (!x.literal && ((x.citada && CORRE_ADENTRO.test(texto)) || /\$\(…\)|`…`/.test(x.texto)) ? '\0' : x.texto);
    for (const t of lista) {
      const w = sinReloj(sinBloque(t.palabras));
      if (!w.length) continue;
      const asignada = /^([A-Za-z_]\w*)(\+?)=/.exec(w[0].texto);
      const vale = asignada ? [asignada[1], [asignada[2] ? '\0' : visto(w[0]).slice(asignada[0].length) || '\0']]
        : w[0].texto === 'for' && w[1] ? [w[1].texto, w.slice(3).map(visto)] : null;
      if (vale) { valores.set(vale[0], [...(valores.get(vale[0]) || []), ...vale[1]]); continue; }
      const programa = nombreDeComando(w[0].texto);
      const resto = w.slice(1);
      const corte = resto.findIndex((x) => x.texto === '--');
      if (programa === 'git') opciones.push(...opcionesOcultas(resto).map(visto));
      if (programa === 'cd') entra.push(...resto.map(visto));
      const operandos = resto.filter((x, k) => (corte !== -1 && k > corte) || x.texto === '-' || !x.texto.startsWith('-'));
      if (programa === 'node' || programa === 'nodejs') {
        if (/^(?:-e|-p)$/.test(resto[0] ? resto[0].texto : '')) continue;
        const prueba = resto.some((x) => x.texto === '--test');
        // (`node --test` corre todos los que recibe, y sin ninguno los busca)
        guiones.push(...(prueba ? (operandos.length ? operandos : [{ texto: '\0' }]) : operandos.slice(0, 1)).map((x) => (x.literal ? x.texto : visto(x))));
      } else if (/^(?:cp|mv|tee|python[\d.]*)$/.test(programa) || (programa === 'uniq' && (operandos.length > 1 || operandos.some((x) => x.partida || x.texto.includes('{'))))
        || (programa === 'git' && resto.some((x) => x.texto === 'mv'))) destinos.push(...operandos.map(visto));
      else if (programa === 'sort' && resto.some((x) => SALIDA_DE_SORT.test(x.texto))) destinos.push(...resto.map((x) => visto(x).replace(SALIDA_DE_SORT, '')));
    }
    if (hondo < 4) for (const x of subs) mirar(x, hondo + 1);
  };
  mirar(String(cmd), 0);
  // lo que puede valer una palabra, con las variables que el comando asigna
  const formasDe = (ruta) => {
    let formas = [ruta];
    for (let vuelta = 0; vuelta < 4 && formas.length < 200; vuelta++) {
      formas = formas.flatMap((f) => {
        const m = [...f.matchAll(/\$(?:(\w+)|\{(\w+)\})/g)].find((x) => valores.has(x[1] || x[2]));
        return m ? valores.get(m[1] || m[2]).map((v) => f.slice(0, m.index) + v + f.slice(m.index + m[0].length)) : [f];
      });
    }
    return formas;
  };
  // (una variable que el comando no asigna no la arma él: vacía, no esconde nada)
  const seVe = (f) => f.replace(/\$\w+|\$\{\w+\}/g, '').replace(/\$\{[^}]*\}|\$\([^()]*\)|`[^`]*`/g, '\0');
  if (opciones.flatMap(formasDe).flatMap((f) => seVe(f).split(/\s+/)).some((f) => /^--ou(?!r)|^-*[\w-]*\0/.test(f))) return true;
  if (destinos.flatMap(formasDe).map(seVe).some((f) => EN_CARPETA_DE_PROGRAMAS.test(f) || CAMBIA_LO_QUE_CORRE.test(f) || puedeSerUnGancho(f)
    || (f.includes('\0') && !ES_UN_DATO.test(f)))) return true;
  const nombraGanchos = CARPETA_DE_GANCHOS.test(cmd);
  if ([...new Set(entra)].flatMap(formasDe).some((f) => /hooks/i.test(f) || (nombraGanchos && /[\0*?[{`]|\$\(/.test(f)))) return true;
  if (!guiones.length || !destinos.length) return false;
  // los nombres que puede tener una ruta, en minúsculas; lo que no se ve queda como `\0`
  const nombres = (ruta) => {
    return formasDe(ruta).flatMap((f) => f.split(/\s+/)).map((f) => f.replace(/\$\([^()]*\)|`[^`]*`|\$\{[^}]*\}|\{[^{}]*\}/g, '\0').replace(/[\\/]+$/, '').split(/[\\/]/).pop()
      .toLowerCase().replace(/\.+$/, '').replace(/[^\w.@+-]/g, '\0'));
  };
  const escritos = destinos.flatMap(nombres);
  if (escritos.some((n) => n.includes('\0') && !ES_UN_DATO.test(n))) return true;
  const programas = escritos.filter((n) => n && (!ES_UN_DATO.test(n) || n === 'package.json'));
  return guiones.flatMap(nombres).some((g) => escritos.includes(g)
    // un guion que no se ve entero o una carpeta (`node pkg` corre su index.js): sólo si no se escribe ningún programa
    || (programas.length > 0 && !/^[^\0]+\.[cm]?js$/.test(g)) || ((g.includes('\0') || ES_UN_DATO.test(g)) && escritos.some((n) => n.includes('\0'))));
}

/**
 * ¿Ningún programa del comando, ni de lo que corre adentro (`$(…)`, `<(…)`), puede correr por su `#!` un archivo que el
 * comando nombra? Cada tramo tiene que ser una forma conocida; lo que no se conoce o no se lee entero no es quieto:
 * - una asignación que no cambia qué programa corre, un `for` sobre una lista de nombres, o las palabras de un bloque
 *   (`do`, `if`, `{`, `done`…) con lo que corre adentro, que también se mira. Sin definir funciones: una puede tomar el
 *   nombre de un lector;
 * - un programa de `VECINOS` por su nombre: así tampoco corre una copia que el comando deje (`cp x.js y && ./y`). No
 *   cuentan las formas que corren otra cosa: una orden de git que no sólo nombra (un `-c`, `bisect run`, `grep -O`), node
 *   por la entrada, con algo detrás de un `--` o con un guion que el mismo comando escribe (`correLoQueEscribe`), `sort
 *   --compress-program`, `sed` con `e` o `w`;
 * - `mkdir`, `rm`, `uptime`, `awk` y `node -e` que sólo leen, `git fetch` y `git push` con un remoto por su nombre,
 *   `git merge` de una rama (cambia archivos como `git checkout`), una consulta de `gh`, `cp` o `mv`
 *   de archivos que no quedan con el nombre de un programa, y python sobre los archivos que recibe.
 * Tampoco si nombra los ganchos o la configuración de git. Una variable donde va la orden o el guion puede valer varias
 * palabras: sólo se aceptan `$HOME/…` y `$PWD/…`, y en `node -e` la de un `for` sobre nombres de archivo.
 */
function comandoQuieto(cmd, deAfuera = new Set(), hondo = 0, sinNode = false) {
  const { tramos: lista, abierta } = require('./marker-command.js').tramos(sinRedireccionesDeSalida(cmd), 'bash');
  // (con las salidas: el destino también puede correr algo, `> $($f).log`)
  const { subs } = require('./marker-command.js').tramos(cmd, 'bash');
  if (abierta || hondo > 3 || CAMBIA_LO_QUE_CORRE.test(cmd) || defineUnaFuncion(cmd) || !seLeeComoBash(cmd)) return false;
  const { VECINOS } = require('./bash-gate-scripts.js');
  const conocido = (n) => VECINOS.has(n) || /^(?:gh|cp|mv|rm|mkdir|uptime|awk|column|pgrep|memory_pressure|wait|python[\d.]*)$/.test(n);
  // el lector saca de una palabra entre comillas dobles el `$(…)` que lleva adentro, sin dejar rastro: no se ve entera
  const recortada = (x) => !x.literal && x.citada && CORRE_ADENTRO.test(cmd);
  const seSabe = (x) => x.literal || !recortada(x) && /^\$(?:HOME|PWD|\{HOME\}|\{PWD\})\/[^$`]*$/.test(x.texto);
  // una palabra que puede valer una opción que no se ve (`git grep $X`, `printf "$X"`)
  const puedeSerOpcion = (x) => !x.literal && (recortada(x) || /^[$`]/.test(x.texto)) && !seSabe(x);
  // un archivo que queda escrito no toma el nombre de un programa ni cae en una carpeta de programas
  const archivoSuelto = (x) => x.literal && /^[\w./~:@+,-]+$/.test(x.texto) && !EN_CARPETA_DE_PROGRAMAS.test(x.texto)
    && !conocido(nombreDeComando(x.texto).toLowerCase().replace(/\.(?:exe|cmd|bat|com)$/, ''));
  const nuevos = lista.map((t) => ({ ...t, w: sinReloj(sinBloque(t.palabras)) }));
  // las variables de un `for` que sólo pueden valer un nombre de archivo
  const listas = new Set(deAfuera);
  const otras = new Set();
  for (const { w } of nuevos) {
    const asignada = w.length && /^([A-Za-z_]\w*)\+?=/.exec(w[0].texto);
    if (asignada) otras.add(asignada[1]);
    else if (w.length > 3 && w[0].texto === 'for') (w.slice(3).every((x) => /^[\w./*-]+$/.test(x.texto)) ? listas : otras).add(w[1].texto);
  }
  for (const n of otras) listas.delete(n);
  // las variables que el comando asigna y que sólo pueden valer la ruta de un archivo: ni una opción ni varias palabras
  const rutas = new Map();
  const asignaAdentro = /\$\{\w+:?=/.test(cmd);
  for (const { w } of nuevos) {
    const a = w.length && /^([A-Za-z_]\w*)\+?=([^]*)$/.exec(w[0].texto);
    const [n, vale] = a ? [a[1], [a[2]]] : w.length > 1 && w[0].texto === 'for' ? [w[1].texto, w.slice(3).map((x) => x.texto)] : [];
    // (`$_` la cambia bash en cada orden, y `${F:=x}` asigna sin que se vea)
    if (n && n !== '_' && !asignaAdentro) rutas.set(n, rutas.get(n) !== false && vale.every((v) => /^(?:\$HOME\/|\$PWD\/)?[\w.~/][\w./~@+-]*$/.test(v)));
  }
  const esUnaRuta = (x) => { const m = !recortada(x) && /^\$(?:(\w+)|\{(\w+)\})(?:\/[\w./@+-]*)?$/.exec(x.texto); return Boolean(m) && rutas.get(m[1] || m[2]) === true; };
  const deLista = (texto) => (texto.match(/\$\w*/g) || []).every((v) => listas.has(v.slice(1)));
  const tramoQuieto = ({ w, heredocs: entradas }) => {
    if (!w.length || (w.length === 1 && /^(?:done|fi|\}|continue|break)$/.test(w[0].texto))) return true;
    const cambia = (n) => VARIABLE_DEL_SHELL.test(n) || VARIABLE_QUE_CORRE.test(n);
    if (w[0].texto === 'for') return w.length > 3 && w[2].texto === 'in' && !cambia(w[1].texto) && !w.some((x) => x.literal && CORRE_ADENTRO.test(x.texto));
    const asignada = /^([A-Za-z_]\w*)\+?=/.exec(w[0].texto);
    if (asignada) return w.length === 1 && !cambia(asignada[1]) && !(w[0].literal && CORRE_ADENTRO.test(w[0].texto)) && !EN_CARPETA_DE_PROGRAMAS.test(w[0].texto);
    const programa = nombreDeComando(w[0].texto);
    if (!w[0].literal || !programaDelSistema(w[0].texto) || !conocido(programa)) return false;
    const resto = w.slice(1);
    if (programa === 'printf') return !resto.length || !(puedeSerOpcion(resto[0]) || resto[0].texto.startsWith('-v'));
    if (programa === 'test' || programa === '[') return !resto.some((x) => x.literal && CORRE_ADENTRO.test(x.texto));
    if (programa === 'tee') return resto.every((x) => x.texto.startsWith('-') || x.redir || (x.literal ? archivoSuelto(x) : !EN_CARPETA_DE_PROGRAMAS.test(x.texto)));
    if (programa === 'git') {
      let i = 1;
      while (w[i] && /^(?:-C|-P|--no-pager)$/.test(w[i].texto)) i += w[i].texto === '-C' ? 2 : 1;
      if (!w[i] || !w.slice(0, i + 1).every(seSabe)) return false;
      // el primero que no es una opción es el remoto, y va por su nombre: una dirección puede correr un programa (`ext::`)
      if (w[i].texto === 'fetch' || w[i].texto === 'push') {
        const opcion = w[i].texto === 'push' ? /^(?:-q|--quiet|-u|--set-upstream)$/ : /^(?:-q|--quiet|-p|--prune|--tags)$/;
        return w.slice(i + 1).every((x) => x.literal && (opcion.test(x.texto) || /^\w[\w./:-]*$/.test(x.texto)))
          && !/[/:]/.test((w.slice(i + 1).find((x) => !x.texto.startsWith('-')) || { texto: '' }).texto);
      }
      if (w[i].texto === 'merge') return w.slice(i + 1).every((x) => x.literal && /^(?:-q|--quiet|--no-edit|--ff-only|--no-ff|--no-commit|--abort|--continue|\w[\w./~^-]*)$/.test(x.texto));
      // (detrás de un `--` que no es el valor de otra opción, nada es una opción)
      const corte = w.findIndex((x, k) => k > i && x.texto === '--' && /^(?:grep|-[lwniEFhHcqI]+)$/.test(w[k - 1].texto));
      if (w[i].texto === 'grep' && (corte < 0 ? w : w.slice(0, corte)).some((x) => puedeSerOpcion(x) || x.partida)) return false;
      return GIT_SOLO_NOMBRA.test(w[i].texto) && !w.some((x) => /^(?:-\w*O|--op|--ou(?!r)|--cacheinfo|--index-info)/.test(x.texto));
    }
    if (programa === 'node' || programa === 'nodejs') {
      if (resto.length > 1 && /^(?:-e|-p)$/.test(resto[0].texto)) {
        return resto.length === 2 && nodeQueLee(resto[1].texto) && (resto[1].literal || (!recortada(resto[1]) && deLista(resto[1].texto)));
      }
      if (sinNode) return false;
      const guion = resto.find((x) => !NODE_SIN_PROGRAMA.test(x.texto));
      return Boolean(guion) && !guion.texto.startsWith('-') && seSabe(guion)
        && !w.some((x) => x.texto === '--' || (x.partida && x.texto.startsWith('--test')));
    }
    if (programa === 'cd') return !resto.some((x) => EN_CARPETA_DE_PROGRAMAS.test(x.texto));
    if (programa === 'sort') return w.every((x) => seSabe(x) && !x.texto.startsWith('--c'));
    if (programa === 'sed') {
      const guion = w.findIndex((x, k) => k > 0 && !x.texto.startsWith('-'));
      return sedQueLee(w.map((x, k) => (k > guion && guion > 0 && esUnaRuta(x) ? { ...x, literal: true, texto: 'x' } : x)));
    }
    if (programa === 'awk') {
      let i = 1;
      // (el valor, también escrito: una variable sin comillas puede traer otra opción)
      while (w[i] && w[i].literal && /^-[Fv]/.test(w[i].texto)) {
        if (w[i].texto.length === 2 && !(w[i + 1] && w[i + 1].literal)) return false;
        i += w[i].texto.length === 2 ? 2 : 1;
      }
      return Boolean(w[i]) && w[i].literal && !w[i].texto.startsWith('-') && !awkHaceAlgo(w[i].texto);
    }
    if (programa === 'gh') {
      return w.length > 2 && w.slice(0, 3).every((x) => x.literal) && /^(?:pr|issue|run|release|workflow)$/.test(w[1].texto)
        && /^(?:list|view|checks|diff|status)$/.test(w[2].texto) && !w.some((x) => puedeSerOpcion(x) || /^(?:-\w*w|--web)/.test(x.texto));
    }
    if (programa === 'cp' || programa === 'mv') {
      // (con extensión: un archivo, no una carpeta con otros adentro)
      const archivos = resto.filter((x) => !(x.literal && /^-[fpnv]+$/.test(x.texto)));
      return archivos.length > 1 && archivos.every(archivoSuelto) && archivos.slice(0, -1).every((x) => /\.\w+$/.test(x.texto));
    }
    if (programa.startsWith('python')) {
      // (el delimitador del heredoc, entre comillas: el shell no le cambia nada al texto)
      const citados = (String(cmd).match(/<<-?[ \t]*(['"])\w+\1/g) || []).length;
      return resto.length > 0 && resto[0].texto === '-' && resto.slice(1).every(archivoSuelto) && entradas.length === 1
        && citados === (String(cmd).match(/<</g) || []).length && pythonSobreSusArgumentos(entradas[0]);
    }
    return true;
  };
  return nuevos.every(tramoQuieto) && subs.every((s) => comandoQuieto(s, listas, hondo + 1, sinNode)) && (hondo > 0 || !correLoQueEscribe(cmd));
}
// (si la lectura se cae, el comando no es quieto: lo que nombra cuenta como que corre)
// `sinNode`: tampoco es quieto el que corre un guion con node, que puede correr lo que recibe
function esQuieto(cmd, sinNode = false) {
  try { return comandoQuieto(cmd, new Set(), 0, sinNode); } catch (e) { logHookError(e); return false; }
}

/**
 * Sin bit de ejecución: ¿cuenta como que corre el guion `real` (ya se sabe que tiene su `#!`), que el comando nombra
 * fuera del lugar del programa? Otro programa puede correrlo (`npx`, `xargs`, `find -exec`, un alias de git, lo que va
 * detrás de un `--`), y ante la duda cuenta (T-1150). Sólo no cuenta el que git tiene sin permiso de ejecución, en un
 * comando que no puede correrlo (`quieto`): un dato de otro guion (`node x.js --files y.js`) o un archivo que se lee. El
 * que git tiene con permiso cuenta como donde el bit se ve; también el que no tiene, o si git no contesta.
 */
const cuentaComoArgumento = (real, { quieto, memo }) => !quieto || modoEnGit(real, memo) !== '100644';

module.exports = { PLATAFORMA, comandoQuieto: esQuieto, cuentaComoArgumento, enElLugarDelPrograma, valoresDeLaVariable, partirComoElShell, palabrasDeLaLista, variableQueCambia, asignacionesDe, primeraYUltima };
