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
const { expandirLlaves } = require('./bash-gate-words.js');
const { heredocs, tramos } = require('./bash-gate-targets.js');
const { ansiC, ansiC32, ansiCZsh, cortarEnNul, palabraDelShell } = require('./bash-gate-expansions.js');
const { valorEnLecturas } = require('./bash-gate-dollar-quotes.js');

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

module.exports = { enElLugarDelPrograma, valoresDeLaVariable, partirComoElShell, palabrasDeLaLista, variableQueCambia, asignacionesDe, primeraYUltima };
