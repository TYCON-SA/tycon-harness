'use strict';
/**
 * command-vars.js — expandir `$VAR` / `${VAR}` en una ruta como lo haría el shell en ESE punto del comando, o decir que
 * no se puede.
 *
 * Lo usa la puerta de la consola (`on-bash-write-gate.js`) para saber adónde escribe un comando antes de decidir si es
 * código del repo de la corrida. Caso: `SP=<scratchpad>; python3 -c "open('$SP/x.cs','w')"` saldría frenado como
 * «EDICIÓN INVISIBLE» si el destino se armara sin expandir, `<repo>/$SP/x.cs`.
 *
 * 🔴 Por qué no el lector compartido del arnés (`scripts/lib/shell-parse.js`): está hecho para el freno de sesiones y el
 * registro de retrospectivas, que sólo miran lo que el comando define; acá eso daría resultados FALSOS, no sólo
 * incompletos:
 *   · guarda sólo la ÚLTIMA asignación: `SP=/tmp/a; … > $SP/1.cs; SP=<repo>/src; … > $SP/2.cs` mandaría los dos a `/tmp/a`;
 *   · toma `$(mktemp -d)` como texto: el destino quedaría `<repo>/$(mktemp/x.cs`, frenado y SIN el aviso de «no resuelta»;
 *   · no mira el ambiente: `D=$HOME/x` quedaría sin resolver y frenaría una escritura fuera del repo;
 *   · y con la asignación sin resolver se caería al valor del ambiente de la MISMA variable, que es otro valor.
 * Un lector por regex también contaría como asignación lo que no lo es: texto entre comillas o en el cuerpo de un
 * heredoc, un `VAR=x cmd` (vale sólo para ese comando), o una asignación que puede no haber pasado (en un subshell,
 * después de `||`, dentro de un `if`/`for`/`while`).
 *
 * Hay más formas: `cond && SP=…`, `… | SP=…`, `SP=… &`, un cuerpo de función, comillas escapadas, comentarios, y
 * entradas armadas para colgarlo o hacerlo tirar (un error adentro del freno es un freno apagado: el hook falla
 * abierto). Por eso el lector es CONSERVADOR: cuenta sólo lo que seguro quedó puesto y ante
 * cualquier forma que no lee del todo dice «no sé» — que frena avisando, nunca deja pasar.
 *
 * Reglas (las mismas que el shell, y «no sé» donde no se puede saber sin ejecutar):
 *   · cuenta la asignación SUELTA al principio de una sentencia (`VAR=…`, `export VAR=…`), fuera de comillas y de
 *     heredocs; vale desde ahí en adelante;
 *   · una asignación que puede no haber quedado puesta (subshell, después de `||` o de `&&`, al lado de un caño `|`,
 *     en segundo plano `&`, dentro de un bloque `if`/`for`/`while`/`until`/`case`, en un cuerpo de función, o de
 *     prefijo de otro comando) deja la variable en «no sé»;
 *   · la variable de un `for` (`for f in …; do …; done`) queda en «no sé» desde el `for`, esté donde esté la palabra
 *     (`time for …` también), y lo que se asigna adentro del cuerpo puede no haber pasado; las demás variables del comando
 *     se siguen leyendo. Con la opción `porVuelta`, si la lista está escrita con palabras literales, adentro del cuerpo la
 *     variable vale cada una: una ruta por vuelta, y quien llama las juzga todas. Un `for ((…))` o un `for` sin un nombre de
 *     variable después no se lee;
 *   · un `do`, `then`, `elif` o `else` sin su `for`/`while`/`if` contado (`time for …`) abre un bloque igual;
 *   · adentro del cuerpo de un bucle (`do … done`), una variable que se asigna más adelante en ese cuerpo es «no sé»:
 *     desde la segunda vuelta vale lo nuevo (`D=docs; for i in 1 2; do cp a $D/x; D=../src; done`);
 *   · un comando con comillas escapadas, comentarios `#` o comillas sin cerrar no se lee: todas sus asignaciones son
 *     «no sé» (la variable no cae al ambiente);
 *   · si el comando no la asignó antes de ese punto, vale el ambiente (`HOME` es la carpeta de la persona);
 *   · una asignación con `$(…)` o comillas invertidas, o que usa algo que no se sabe, también es «no sé» — y «no sé»
 *     NO cae al ambiente;
 *   · `${VAR:-x}`, `${VAR%…}` y demás formas con operador: «no sé» (no se interpretan);
 *   · `$(…)` o comillas invertidas en la ruta misma: «no sé»;
 *   · si el texto del destino aparece varias veces y en cada lugar daría otra ruta: «no sé».
 * Quien llama decide qué hacer con «no sé»; la puerta de la consola lo resuelve del lado seguro y lo dice en el mensaje.
 *
 * El lector común se mide en sombra: con la lectura doble prendida (`activarLecturaDoble`, que el freno llama sólo
 * cuando corre como gancho), `expandirRuta` y `asignaciones` leen también con `leerComando` y anotan cada diferencia en
 * la máquina (lib/command-vars-dual.js). Lo que devuelven es siempre lo de este lector.
 */

const os = require('os');
const path = require('path');
const { slashPath } = require('./path-resolver.js');

const NO_SE = Symbol('no-se');

// El decodificador de `$'…'` es el del lector compartido: se carga al primer uso, y sin él (una instalación a medias)
// una cadena `$'…'` queda en «no sé»
let lectorCompartido;
/**
 * El cuerpo de una cadena `$'…'` (lo de adentro de las comillas) como lo dejan los dos shells: `valor` como bash (los
 * escapes decodificados y cortado en el primer NUL) y `zsh` como zsh, que deja la letra de un escape que no conoce
 * (`\p` es `p`) y arma otros (`\C-@`). `conNul` y `zshConNul` dicen si había un NUL: bash corta sólo el pedazo y zsh la
 * palabra entera, así que lo que sigue a la cadena en la misma palabra queda distinto. Null si el lector compartido no
 * está o no trae los dos decodificadores.
 */
function cadenaAnsiC(cuerpo) {
  if (lectorCompartido === undefined) {
    try { lectorCompartido = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'shell-parse.js')); } catch { lectorCompartido = null; }
  }
  const lc = lectorCompartido;
  if (!lc || typeof lc.cutAtNul !== 'function' || typeof lc.decodeAnsiCZsh !== 'function') return null;
  const deBash = lc.decodeAnsiC(String(cuerpo));
  const deZsh = lc.decodeAnsiCZsh(String(cuerpo));
  return { valor: lc.cutAtNul(deBash), conNul: deBash.includes('\0'), zsh: lc.cutAtNul(deZsh), zshConNul: deZsh.includes('\0') };
}

/** Dónde cierra la cadena `$'…'` que abre en `i` (el índice de su `$`): el de su comilla final, o -1 si no cierra. */
function cierreAnsiC(s, i) {
  for (let j = i + 2; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === "'") return j;
  }
  return -1;
}

// 🔴 Los textos que estas funciones devuelven se arman por tramos (lo que queda igual se copia entero y lo que se blanquea
// se reemplaza de una vez), nunca de a una letra: `out += c`, o un `replace` que encuentra cada letra por separado, deja
// en memoria un pedazo por letra hasta el final, y el recolector los copia una y otra vez: el tiempo crece más que el
// largo del comando (T25 y T26 de bash-write-unresolved-path).
const blanqueado = (t, tramo = /[^\n]+/g) => t.replace(tramo, (m) => ' '.repeat(m.length));

/** El texto con cada `$(…)` en blanco (mismo largo): lo que corre adentro va en otro shell. */
function sinSubcomandos(s) {
  let out = '';
  let desde = 0;    // lo que va de acá en adelante todavía no se copió
  for (let i = s.indexOf('$('); i >= 0; i = s.indexOf('$(', i + 1)) {
    // su cierre: el `)` que deja en cero los paréntesis abiertos desde el suyo (sin cierre, el final del texto)
    let prof = 1;
    let k = i + 2;
    for (; k < s.length; k++) { if (s[k] === '(') prof++; else if (s[k] === ')' && --prof === 0) break; }
    // adentro, en blanco salvo los saltos de línea y los `$(` de otros adentro, que quedan
    const adentro = s.slice(i + 2, k);
    out += s.slice(desde, i + 2) + adentro.split('$(').map((t) => blanqueado(t)).join('$(');
    desde = k;
    i = k;
  }
  return out + s.slice(desde);
}
const BLOQUE_ABRE = new Set(['if', 'while', 'until', 'for', 'case', 'select']);
const BLOQUE_CIERRA = new Set(['fi', 'done', 'esac']);

/** El último índice de la palabra que sigue a `i` (sus pedazos sueltos, entre comillas o `$'…'`), o `i` si no sigue nada. */
function finDeLaPalabra(s, i, deLaPalabra) {
  let k = i;
  for (;;) {
    const c = s[k + 1];
    let fin = -1;
    if (c === '$' && s[k + 2] === "'") fin = cierreAnsiC(s, k + 1);
    else if (c === "'") fin = s.indexOf("'", k + 2);
    else if (c === '"') { for (let m = k + 2; m < s.length; m++) { if (s[m] === '\\') { m++; continue; } if (s[m] === '"') { fin = m; break; } } }
    else if (deLaPalabra(c)) { k++; continue; }
    else return k;
    if (fin < 0) return k;
    k = fin;
  }
}

// Vive acá, al lado del decodificador de `$'…'`, para que el módulo del freno que la usa quede debajo del tope de tamaño
/**
 * El comando con las comillas pegadas en medio de una palabra resueltas, como las deja el shell: `sp""ecs/h.md` y
 * `specs/"h".md` son `specs/h.md`. Sólo las que van fuera de otras comillas, pegadas a la palabra por algún lado y con un
 * texto sin espacios ni caracteres del shell adentro; lo demás queda como está. Las de una opción (`sed -i''`) también:
 * ahí la forma escrita decide cómo la lee el programa. Una cadena `$'…'`, pegada o sola, queda decodificada y cortada en
 * el NUL: `sp$'\x65cs'/h.md` es `specs/h.md`. Con `zsh`, como la decodifica zsh, y el NUL corta también lo que sigue en
 * la palabra: zsh corta la palabra entera.
 */
function sinComillasPegadas(cmd, { zsh = false } = {}) {
  const s = String(cmd);
  const deLaPalabra = (ch) => ch !== undefined && !/[\s'"`;&|<>()]/.test(ch);
  const SIN_NADA_DEL_SHELL = /^[^\s'"`$\\;&|<>(){}*?[\]!#~]*$/;
  const CORTA_LA_PALABRA = /[\s;&|<>()]/;
  let out = '';
  // la palabra al final de `out`: si ya empezó y si empezó con `-` (una opción). Se lleva al agregar a `out`, letra por
  // letra, para no recorrer `out` entero en cada comilla: así el costo crece con el largo del comando y no con su cuadrado
  let enPalabra = false;
  let deUnaOpcion = false;
  const agregar = (t) => {
    for (let m = 0; m < t.length; m++) {
      if (CORTA_LA_PALABRA.test(t[m])) { enPalabra = false; deUnaOpcion = false; } else if (!enPalabra) { enPalabra = true; deUnaOpcion = t[m] === '-'; }
    }
    out += t;
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') { agregar(ch + (s[i + 1] ?? '')); i++; continue; }
    if (ch === '$' && s[i + 1] === "'") {
      const j = cierreAnsiC(s, i);
      if (j < 0) { agregar(s.slice(i)); break; }
      const cadena = cadenaAnsiC(s.slice(i + 2, j));
      const pegada = deLaPalabra(s[i - 1]) || deLaPalabra(s[j + 1]);
      const valor = cadena && (zsh ? cadena.zsh : cadena.valor);
      // una sola y vacía queda como un argumento vacío: sacarla correría los que siguen
      if (!cadena || deUnaOpcion || !SIN_NADA_DEL_SHELL.test(valor) || (!valor && !pegada)) { agregar(s.slice(i, j + 1)); i = j; continue; }
      agregar(valor);
      i = j;
      if (zsh && cadena.zshConNul) i = finDeLaPalabra(s, i, deLaPalabra);
      continue;
    }
    if (ch !== "'" && ch !== '"') { agregar(ch); continue; }
    let j = i + 1;
    if (ch === "'") { while (j < s.length && s[j] !== "'") j++; } else { while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; }
    if (j >= s.length) { agregar(s.slice(i)); break; }
    const adentro = s.slice(i + 1, j);
    const pegada = deLaPalabra(s[i - 1]) || deLaPalabra(s[j + 1]);
    agregar(pegada && !deUnaOpcion && SIN_NADA_DEL_SHELL.test(adentro) ? adentro : s.slice(i, j + 1));
    i = j;
  }
  return out;
}

/**
 * El valor de una asignación como lo deja bash: fuera de comillas `\x` es `x`; entre comillas dobles la contrabarra sólo
 * escapa `$`, `` ` ``, `"`, `\` y el salto de línea; entre comillas simples todo es literal. Un `$` o un `` ` `` literal (escapado o
 * entre comillas simples) no se puede representar para la expansión que sigue: da null («no sé»). Una cadena `$'…'` fuera
 * de comillas se decodifica como en bash, cortada en el NUL. «No sé» si bash y zsh la leen distinto (un escape que bash
 * no conoce, o un NUL con algo pegado detrás) o si trae un blanco, que parte `$F` sin comillas en varias palabras. Lineal.
 */
function sinEscapesDelShell(v) {
  const s = String(v);
  // `$"…"` (comillas de bash con traducción) y `$\x` (un `$` literal pegado a lo que sigue): «no sé»
  if (/\$["\\]/.test(s)) return null;
  let out = '';
  let modo = '';
  // un `$nombre` que se está escribiendo ('' no, 'empieza' recién el `$`, 'sigue' ya con letras) y si lo último fue una
  // comilla o una contrabarra que se quitó: si después viene una letra, quitarlas pegaría dos palabras en otra variable
  // (`$x''do` no es `$xdo`): «no sé»
  let nombre = '';
  let corte = false;
  // adentro de `${…}` una comilla o contrabarra es «bad substitution» para bash (corta la línea y deja el valor anterior)
  let enLlave = false;
  const emitir = (c, deUnDolar = false) => {
    const letra = /[A-Za-z0-9_]/.test(c);
    if (corte && nombre && (letra || (nombre === 'empieza' && c === '{'))) return false;
    corte = false;
    if (nombre === 'empieza' && c === '{') enLlave = true;
    else if (enLlave && c === '}') enLlave = false;
    if (deUnDolar) nombre = 'empieza';
    else if (nombre === 'empieza' && /[A-Za-z_]/.test(c)) nombre = 'sigue';
    else if (!(nombre === 'sigue' && letra)) nombre = '';
    out += c;
    return true;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (enLlave && (c === "'" || c === '"' || c === '\\')) return null;
    if (modo === "'") {
      if (c === "'") { modo = ''; corte = true; continue; }
      if (c === '$' || c === '`') return null;
      if (!emitir(c)) return null;
      continue;
    }
    if (c === '\\' && i + 1 < s.length) {
      const sig = s[i + 1];
      if (modo === '"' && !'$`"\\\n'.includes(sig)) { if (!emitir(c)) return null; continue; }
      i++;
      if (sig === '$' || sig === '`') return null;
      corte = true;
      if (sig !== '\n' && !emitir(sig)) return null;
      continue;
    }
    if (modo === '"' && c === '"') { modo = ''; corte = true; continue; }
    if (modo === '' && (c === "'" || c === '"')) { modo = c; corte = true; continue; }
    if (c === '$' && s[i + 1] === "'") {
      // adentro de comillas dobles `$'…'` es texto con un `$` de verdad, que la expansión que sigue no puede representar
      if (modo === '"') return null;
      const fin = cierreAnsiC(s, i);
      const cadena = fin < 0 ? null : cadenaAnsiC(s.slice(i + 2, fin));
      // «no sé» también si bash y zsh la decodifican distinto, y con un blanco: sin comillas, `$F` se parte en palabras
      if (!cadena || cadena.valor !== cadena.zsh || ((cadena.conNul || cadena.zshConNul) && fin + 1 < s.length) || /[$`\s]/.test(cadena.valor)) return null;
      corte = true;
      for (const ch of cadena.valor) if (!emitir(ch)) return null;
      corte = true;
      i = fin;
      continue;
    }
    if (!emitir(c, c === '$')) return null;
  }
  return out;
}

/**
 * El comando con el cuerpo de cada heredoc en blanco (mismas posiciones; los saltos de línea quedan). Recorrido por
 * líneas, lineal: con muchas aperturas sin cierre una regex con `[\s\S]*?` es cuadrática. Un heredoc sin
 * cierre deja en blanco el resto del comando: lo que sigue es su cuerpo.
 * `cuerpoAsigna`: el cuerpo de un heredoc sin comillas trae algo que asigna al expandirse (`$((SP=7))`, `${SP:=7}`,
 * `$[SP=7]`). Con una orden interna (`echo`, `:`, `read`…) el shell lo expande en el shell actual y la asignación queda
 * (T-1334); el lector no sabe qué orden es interna, así que cualquiera deja el comando sin leer.
 */
const BLANCO_QUE_BASH_NO_CORTA = /[\r\v\f\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/;
// la palabra detrás de cada `<<` (no `<<<`), con sus comillas (una sin cerrar llega al final del renglón)
const PALABRA_DE_APERTURA = /(?<!<)<<(?!<)-?[ \t]*((?:"[^"\n]*"?|'[^'\n]*'?|[^\s;&|()<>"'])+)/g;
/**
 * ¿Algún `<<` del renglón tiene un delimitador con `$`, comilla invertida, barra o un blanco entre comillas
 * (`<<'E O F'`: el shell cierra en `E O F` y la búsqueda de aperturas, en `E`)? Sólo cuentan los `<<` que el shell lee
 * como apertura (`candidatos`): uno entre comillas (`"a<<$b"`, un desplazamiento en `awk '{print 1<<$2}'`) no abre nada
 * (T-1395). Con `candidatos` null (las comillas del comando no se pueden seguir por renglón), cuentan todos.
 */
// la misma palabra, leída justo en un `<<` dado: la búsqueda global no sirve con `candidatos`, porque la palabra de un
// `<<` entre comillas puede seguir hasta el fin del renglón y llevarse la apertura de verdad (`"a<<'b" <<\EOF`)
const PALABRA_DE_APERTURA_EN = new RegExp(PALABRA_DE_APERTURA.source, 'y');
function delimitadorConExpansion(linea, candidatos = null) {
  if (!candidatos) {
    for (const m of linea.matchAll(PALABRA_DE_APERTURA)) if (/[$`\\\s]/.test(m[1])) return true;
    return false;
  }
  for (const j of candidatos) {
    PALABRA_DE_APERTURA_EN.lastIndex = j;
    const m = PALABRA_DE_APERTURA_EN.exec(linea);
    if (m && /[$`\\\s]/.test(m[1])) return true;
  }
  return false;
}
/**
 * ¿Las comillas del comando se pueden seguir renglón por renglón? No si alguna cruza un salto de línea (el renglón
 * siguiente arranca adentro), ni con `$(…)`, `${…}` o comillas invertidas, que traen comillas propias adentro de otras.
 */
function comillasPorRenglon(cmd) {
  if (/\$[({]|`/.test(cmd)) return false;
  let q = null;
  for (const c of cmd) {
    if (q) { if (c === q) q = null; else if (c === '\n') return false; } else if (c === '"' || c === "'") q = c;
  }
  return q === null;
}
function analizarHeredocs(cmd) {
  const lineas = String(cmd || '').split('\n');
  const pendientes = [];          // los heredocs abiertos, en orden: `{ fin, expande }`
  let dudoso = false;
  let cuerpos = '';               // los renglones de los cuerpos que se expanden (un `${a[` puede seguir abajo)
  // un blanco que JavaScript corta y bash no (`\r`, `\v`, `\f`, el espacio duro y los blancos Unicode) cambia la
  // palabra del delimitador: con `<<EOF\r`, bash cierra en `EOF\r` y este lector en `EOF`, y lo de en medio se leería
  // como comandos. Con un heredoc en el comando, «no sé»
  if (/<</.test(cmd) && BLANCO_QUE_BASH_NO_CORTA.test(String(cmd))) dudoso = true;
  const porRenglon = /<</.test(cmd) && comillasPorRenglon(String(cmd));
  for (let i = 0; i < lineas.length; i++) {
    if (pendientes.length) {
      // el cierre es el renglón exacto, como lo pide el shell: con `<<-`, sólo tabs adelante; nunca blancos de más (un
      // ` EOF` o `EOF ` es cuerpo, y leerlo como cierre haría leer como comandos lo que sigue)
      if ((pendientes[0].conGuion ? lineas[i].replace(/^\t+/, '') : lineas[i]) === pendientes[0].fin) pendientes.shift();
      else {
        if (pendientes[0].expande) cuerpos += `${lineas[i]}\n`;
        lineas[i] = ' '.repeat(lineas[i].length);
      }
      continue;
    }
    const re = /<<(-?)[ \t]*(['"]?)([^\s'"<>;&|()$`\\]+)\2/g;
    // `<<\EOF` no lo lee esta búsqueda: su cuerpo quedaría leído como comandos (`SP=7` adentro). «No sé». Lo mismo con
    // un delimitador que lleva `$`, comilla invertida o barra, con comillas o sin ellas (`<<$X`, `<<"$X"`, `<<'a $X'`,
    // `<<$'EOF'`): el shell lo toma literal y el cuerpo no se puede leer como comandos
    const abiertos = aperturasQueAbren(lineas[i]);
    if (delimitadorConExpansion(lineas[i], porRenglon ? abiertos.candidatos : null)) dudoso = true;
    let m;
    while ((m = re.exec(lineas[i]))) {
      pendientes.push({ fin: m[3], expande: !m[2], conGuion: m[1] === '-' });
      if (!abiertos.has(m.index)) dudoso = true;
    }
  }
  // un `:` al final: el último renglón del cuerpo no es un `echo` del comando (aritmeticaQueAsigna lo dejaría pasar)
  const cuerpoAsigna = cuerpos.includes('$') && (asignaEnLlaves(cuerpos) || aritmeticaQueAsigna(`${cuerpos}:`));
  // un heredoc sin cierre (o un `<<` que no era uno: entre comillas, `<<<`) deja el resto en blanco: «no sé»
  return { texto: lineas.join('\n'), sinCierre: pendientes.length > 0 || dudoso, cuerpoAsigna };
}
function sinCuerposDeHeredoc(cmd) { return analizarHeredocs(cmd).texto; }

// lo que va detrás del `<<` de un heredoc que el shell abre: el delimitador, sin pegarse a una comilla
const RESTO_DE_APERTURA = /<<(?!<)-?[ \t]*(['"]?)([^\s'"<>;&|()$`\\-][^\s'"<>;&|()$`\\]*)\1(?=[\s;&|()<>]|$)/y;

/**
 * Dónde empieza cada `<<` de una línea que el shell abre como heredoc: no entre comillas, no escapado con una barra
 * (`\<<EOF` es un `<` y una redirección, T-1392), no en `<<<`, no adentro de una cuenta `$(( … ))` (ahí es un
 * desplazamiento), no adentro de un `$(…)` o unas comillas invertidas que cierran en la misma línea (`echo $(cat <<EOF)`:
 * el shell no lee los renglones que siguen como su cuerpo, T-1393), y con la palabra sin pegarse a una comilla. La línea
 * se recorre una vez, llevando si se está entre comillas y cuántos paréntesis de la cuenta siguen abiertos: una cuenta
 * ya cerrada (`echo $((n+1)); cat > $SP/a <<EOF`) no esconde el heredoc que sigue (T-1195). Una cuenta sin cierre en la
 * línea esconde el resto, del lado seguro. En `candidatos` (del Set devuelto), todos los `<<` que el shell lee como
 * apertura, se entienda o no su palabra (`<<$X`, `<<\EOF`): ahí importa cómo es el delimitador (T-1395).
 */
function aperturasQueAbren(linea) {
  const out = new Set();
  const candidatos = new Set();
  let comilla = null;
  let cuenta = 0;              // los paréntesis abiertos de la cuenta `$((` en curso; 0 es fuera de una cuenta
  let comillaDeLaCuenta = null;
  // los `$(…)` y las comillas invertidas abiertos fuera de comillas, con los heredocs que abren adentro: si cierran en
  // esta línea, esos heredocs no tienen cuerpo en las que siguen
  const subcomandos = [];
  for (let j = 0; j < linea.length; j++) {
    const c = linea[j];
    // fuera de comillas simples, una barra escapa lo que sigue
    if (c === '\\' && comilla !== "'") { j++; continue; }
    if (c === '<' && linea[j + 1] === '<' && linea[j - 1] !== '<' && !comilla && !cuenta) {
      if (linea[j + 2] !== '<') candidatos.add(j);
      RESTO_DE_APERTURA.lastIndex = j;
      const m = RESTO_DE_APERTURA.exec(linea);
      if (m) {
        if (subcomandos.length) subcomandos[subcomandos.length - 1].aperturas.push(j); else out.add(j);
        // como la búsqueda global: sigue detrás de lo que leyó (sus comillas van de a par, y no hay `$` ni otro `<<`)
        j += m[0].length - 1;
        continue;
      }
    }
    if (comilla) { if (c === comilla) comilla = null; } else if (c === '"' || c === "'") comilla = c;
    // un paréntesis entre comillas adentro de la cuenta (`echo "))"` en un `$(…)` suyo) no abre ni cierra: se cuentan
    // sólo los que están como la cuenta, entre las mismas comillas que su `$((` (ninguna, o las dobles de `"$((…))"`)
    if (cuenta) { if (comilla === comillaDeLaCuenta) { if (c === '(') cuenta++; else if (c === ')') cuenta--; } } else if (c === '$' && linea[j + 1] === '(' && linea[j + 2] === '(') { cuenta = 2; comillaDeLaCuenta = comilla; j += 2; } else if (!comilla) {
      const ultimo = subcomandos[subcomandos.length - 1];
      // también `<(…)`, `>(…)` y el `=(…)` de zsh: corren aparte, como un `$(…)`
      if ('$<>='.includes(c) && linea[j + 1] === '(') { subcomandos.push({ prof: 1, aperturas: [] }); j++; } else if (c === '`') {
        if (ultimo && ultimo.invertidas) subcomandos.pop(); else subcomandos.push({ invertidas: true, aperturas: [] });
      } else if (ultimo && !ultimo.invertidas) { if (c === '(') ultimo.prof++; else if (c === ')' && --ultimo.prof === 0) subcomandos.pop(); }
    }
  }
  // un `$(…)` que sigue en la línea de abajo lleva su heredoc adentro, con su cuerpo debajo, como antes
  for (const sub of subcomandos) for (const j of sub.aperturas) out.add(j);
  out.candidatos = candidatos;
  return out;
}

/** ¿El comando tiene algo que este lector no sabe leer del todo? (comillas escapadas, comentarios, comillas sin cerrar) */
function ilegible(s) {
  if (/\\["'`]/.test(s)) return true;
  // un `#` que abre comentario: al principio o después de un espacio/separador, fuera de comillas
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '#' && (i === 0 || /[\s;&|(]/.test(s[i - 1]))) return true;
  }
  return q !== null;
}

// Lo que cambia una variable sin la forma `VAR=…` que este lector entiende, o lo que no sabe leer (imitar al shell no
// converge, así que la lista es cerrada y todo lo demás es «no sé»). Con las de zsh: `integer D=5`, `float D=5`,
// `private D=…` y `emulate zsh -c 'D=…'` (T-1538).
// 🔴 Sólo `[ \t]` entre piezas, nunca `\s*`: sobre el cuerpo de un heredoc en blanco (miles de líneas de espacios) un
// `\s*` que cruza saltos de línea vuelve cuadrática la búsqueda (medido: 11 s con 20000 líneas).
const ORDENES_QUE_ASIGNAN = /(^|[\s;&|(){}])(declare|typeset|local|readonly|integer|float|private|emulate|export[ \t]+-|eval|read|readarray|mapfile|printf[ \t]+-v[^\s;&|()]*|source|unset|let|getopts|trap)(?=[\s;]|$)/;
const PUNTO_COMO_SOURCE = /(^|[;&|(){}\n])[ \t]*\.[ \t]+\S/;
// Lo que asigna al expandirse, aun entre comillas dobles (T-1334). Un `=` adentro de `${…}` (hasta su primer `}` o
// salto de línea), salvo detrás de una lectura (`${v:-a=b}`, `${v%%=*}`, `${1#*=}`, `${a[0]%=*}`): `${v=…}`, `${v:=…}`,
// `${v::=…}` de zsh (asigna siempre), los modificadores de zsh (`${=v::=…}`), una cuenta en el índice o en el corte de
// bash (`${a[v=7]}`, `${v:n=9}`). Además: el nombre armado (`${${v}=…}`), cualquier `${(` de zsh con un `=` detrás (sus
// banderas no tienen largo fijo), el subíndice sin llaves de zsh (`$a[v=7]`) y la cuenta vieja `$[v=7]` (bash y zsh).
// Un recorrido con punteros que sólo avanzan: lineal aunque haya miles de `${` sin cerrar.
const LECTURA_EN_LLAVES = /(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+|[@*#?$!-])(?:\[[^\]=\n]{0,200}\])?:?[-+?#%\/^,}]/y;
// El comando con lo de adentro de las comillas simples en blanco (no se expande); entre comillas dobles, `'` es letra
function sinComillasSimples(s) {
  let out = '';
  let desde = 0;    // lo que va de acá en adelante todavía no se copió
  let dobles = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') dobles = !dobles;
    else if (c === "'" && !dobles) {
      const fin = s.indexOf("'", i + 1);
      if (fin < 0) return s;
      out += s.slice(desde, i + 1) + ' '.repeat(fin - i - 1);
      desde = fin;
      i = fin;
    }
  }
  return out + s.slice(desde);
}
function asignaEnLlaves(s) {
  if (s.includes('$[')) return true;
  const zsh = s.indexOf('${(');
  if (zsh >= 0 && s.indexOf('=', zsh) >= 0) return true;
  // `$a[v=7]`: un `=` antes del `]` (o del salto de línea), con punteros que sólo avanzan
  let cierre = -1;
  let igualDelIndice = -1;
  for (const m of s.matchAll(/\$[A-Za-z_][A-Za-z0-9_]*\[/g)) {
    const desde = m.index + m[0].length;
    if (cierre < desde) { cierre = desde; while (cierre < s.length && s[cierre] !== ']' && s[cierre] !== '\n') cierre++; }
    if (igualDelIndice < desde) { const k = s.indexOf('=', desde); igualDelIndice = k < 0 ? s.length : k; }
    if (igualDelIndice < cierre || s.slice(desde, cierre).includes('$')) return true;
  }
  let corte = -1;   // el próximo `}` o salto de línea
  let igual = -1;   // el próximo `=`
  for (let i = s.indexOf('${'); i >= 0; i = s.indexOf('${', i + 2)) {
    if (corte < i + 2) { corte = i + 2; while (corte < s.length && s[corte] !== '}' && s[corte] !== '\n') corte++; }
    if (igual < i + 2) { const k = s.indexOf('=', i + 2); igual = k < 0 ? s.length : k; }
    const adentro = s.indexOf('${', i + 2);
    // `${${v}=…}`: un `${` adentro y el `=` justo detrás de su cierre
    if (adentro >= 0 && adentro < corte && s[corte] === '}' && /^:{0,2}=/.test(s.slice(corte + 1, corte + 4))) return true;
    LECTURA_EN_LLAVES.lastIndex = i + 2;
    const m = LECTURA_EN_LLAVES.exec(s);
    const lectura = m ? i + 2 + m[0].length - 1 : -1;   // dónde termina la lectura (`${v:-`, `${a[i]%`, `${v}`)
    if (lectura >= 0 && lectura <= Math.min(igual, corte)) continue;
    // sin cerrar en el renglón (`${a[` + salto + `v=1]}`), con otra expansión adentro (`${a[${i}+(v=1)]}`, cuyo `=`
    // queda detrás del primer `}`), o con un `=`: puede asignar
    if (corte >= s.length || s[corte] !== '}' || igual < corte || s.slice(i + 2, corte).includes('$')) return true;
  }
  return false;
}

/**
 * El comando con lo que está ADENTRO de comillas en blanco (las comillas quedan). Las reglas de forma se miran sobre
 * esto: un `f.close()` dentro de un `python3 -c "…"` no es una función de shell (y la regla de funciones lo frenaría).
 * Con `expansiones`, el `$` de adentro de unas comillas dobles queda: ahí el shell expande, y quien lee el resultado
 * sabe que la palabra no se lee tal cual (`curl -d "$X" D[0]=…`).
 */
function fueraDeComillas(s, expansiones = false) {
  let out = '';
  let desde = 0;    // lo que va de acá en adelante todavía no se copió
  for (let i = 0; i < s.length; i++) {
    const q = s[i];
    if (q !== '"' && q !== "'" && q !== '`') continue;
    // hasta su cierre (sin cierre, hasta el final), en blanco salvo los saltos de línea y, con `expansiones`, los `$`
    // de unas comillas dobles
    let fin = s.indexOf(q, i + 1);
    if (fin < 0) fin = s.length;
    const adentro = s.slice(i + 1, fin);
    out += s.slice(desde, i + 1) + blanqueado(adentro, expansiones && q === '"' ? /[^\n$]+/g : undefined);
    desde = fin;
    i = fin;
  }
  return out + s.slice(desde);
}

/**
 * ¿`fueraDeComillas` sigue al shell en este comando? No, si un tramo entre comillas tiene un `$(` o comillas invertidas
 * y, en el mismo tramo, otra comilla o un paréntesis sin cerrar: adentro de un `$(…)` las comillas empiezan de nuevo
 * (`X="$(echo 'a"b')"`), y el blanqueo corta el tramo en el lugar equivocado. Una pasada.
 */
function comillasQueSeLeen(s) {
  let q = null;
  let sub = false;
  let abiertos = 0;
  let otra = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!q) {
      if (c === '"' || c === "'" || c === '`') { q = c; sub = c === '`'; abiertos = 0; otra = false; }
      continue;
    }
    if (c === q) {
      if (sub && (otra || abiertos !== 0)) return false;
      q = null;
      continue;
    }
    if (q === "'") continue;
    if (c === '$' && s[i + 1] === '(') sub = true;
    else if (c === '`') sub = true;
    else if (c === '(') abiertos++;
    else if (c === ')') abiertos--;
    else if (c === '"' || c === "'") otra = true;
  }
  return !(q && sub);
}

/**
 * ¿Alguna cuenta `$(( … ))` del texto asigna (`N = 5`, `x += 1`, `i++`)? Una que sólo cuenta (`$(( $(wc -l < f) - N0 ))`)
 * no cambia ninguna variable. Lo que corre en un `$(…)` de adentro va en un subshell: no asigna afuera. Sin cierre, sí.
 * Un desplazamiento (`1 << 2`) también cuenta como «no sé»: el lector de heredocs lo confunde con una apertura.
 * Una variable adentro (`$((e))`, `$(( N0 ))`) se evalúa como cuenta: si vale `D=0`, asigna. Sólo se la deja pasar en
 * el `echo` o `printf` final del comando, sin redirección: lo que asigne ahí ya no cambia ningún destino.
 * Con `leidas`, una cuenta que se lee entera (`cuentaLeida`) no cuenta acá: va a `leidas`, y `asignaciones` decide si
 * cambia sólo los nombres que asigna a la vista (T-1195).
 */
function aritmeticaQueAsigna(s, leidas = null, contadores = new Set(), ordenes = false) {
  if (ordenes && ordenQueAsigna(s, leidas)) return true;
  const f = fueraDeComillas(s);
  const corte = Math.max(f.lastIndexOf(';'), f.lastIndexOf('&'), f.lastIndexOf('|'), f.lastIndexOf('\n'));
  const cola = f.slice(corte + 1);
  const desdeLaCola = /^\s*(?:echo|printf(?!\s+-v))\s/.test(cola) && !/[<>]/.test(cola) ? corte + 1 : Infinity;
  // con una sustitución de comando (`$(…)` o comillas invertidas) en el comando, ninguna cuenta se lee entera: así lo
  // pide también la lista cerrada de los contadores (T-1195), y el lector se queda con lo más estricto de los dos
  const conSustitucion = /`|\$\((?!\()/.test(s.replace(/\$\(\([^()]*\)\)/g, '0'))
    // un cambio de carpeta tampoco: cambia adónde caen las rutas relativas, y el lector de cuentas no lo sigue
    || /(^|[\s;&|(])(?:cd|pushd|popd)(?=[\s;&|)]|$)/.test(f);
  for (let i = s.indexOf('$(('); i >= 0; i = s.indexOf('$((', i + 3)) {
    let prof = 0;
    let k = i + 1;
    for (; k < s.length; k++) { if (s[k] === '(') prof++; else if (s[k] === ')' && --prof === 0) break; }
    if (k >= s.length) return true;
    const cruda = s.slice(i + 3, k - 1);
    let cuenta = cruda;
    const contador = CUENTA_CONTADOR.exec(cuenta);
    if (contador && contadores.has(contador[1] || contador[2])) continue;
    for (let antes = null; antes !== cuenta;) { antes = cuenta; cuenta = cuenta.replace(/\$\([^()]*\)/g, '0'); }
    const asigna = /[()]/.test(cuenta) || /(^|[^=!<>])=(?!=)|\+\+|--|<<|>>/.test(cuenta) || (/[A-Za-z_]/.test(cuenta) && i < desdeLaCola);
    if (!asigna) {
      // una cuenta sin nombres que puede fallar (`$((1/0))`, `$((08))`) no asigna, pero corta el resto de su renglón: lo
      // que se asigna después puede no haber corrido. Va a `leidas` para que `conCuentasLeidas` corte; sin `leidas`
      // (o con una sustitución en el comando), «no sé». En el `echo` final no hay nada después que cortar
      if (i >= desdeLaCola || CUENTA_QUE_NO_FALLA.test(cuenta)) continue;
      const leida = leidas && !conSustitucion ? cuentaLeida(cuenta) : null;
      if (!leida) return true;
      leidas.set(i, { pos: i, ...leida });
      continue;
    }
    const leida = leidas && !conSustitucion ? cuentaLeida(cruda) : null;
    if (!leida) return true;
    leidas.set(i, { pos: i, ...leida });
  }
  return false;
}

// Dónde puede empezar una orden de cuenta `(( … ))` (no `$((`): detrás de un blanco o de un separador (también después
// de `time -p`, `repeat 1` o una redirección de zsh), o pegada a `if`, `while`, `until`, `then`, `do`, `else`, `elif` o
// `time`. Pegada a otra palabra (`print((a, b))` en un `python3 -c`) no lo es
const ANTES_DE_UNA_ORDEN_DE_CUENTA = /(?:^|[\s;&|({!]|(?:^|[\s;&|({!])(?:if|while|until|then|do|else|elif|time))(?=\(\()/g;
/**
 * Las órdenes de cuenta del texto, `[inicio, cierre]` (el cierre, el último `)`; -1 si no cierra). Asignan como una
 * cuenta `$(( … ))`: `(( D = 5 ))`, `(( n++ ))`, y `(( e ))` si `e` vale `D=5` (T-1428). Una que el texto no deja ver
 * del todo (entre comillas, un subshell `((cd x) )`) cuenta igual: del lado seguro. Lineal: una orden adentro de otra no
 * se vuelve a recorrer.
 */
function ordenesDeCuenta(s) {
  const out = [];
  let hasta = -1;
  for (const m of s.matchAll(ANTES_DE_UNA_ORDEN_DE_CUENTA)) {
    const p = m.index + m[0].length;
    // los paréntesis de adentro de un `$((`
    if (p <= hasta || (s[p - 1] === '(' && s[p - 2] === '$')) continue;
    let prof = 0;
    let k = p;
    for (; k < s.length; k++) { if (s[k] === '(') prof++; else if (s[k] === ')' && --prof === 0) break; }
    if (k >= s.length) { out.push([p, -1]); break; }
    out.push([p, k]);
    hasta = k;
  }
  return out;
}
/**
 * ¿Alguna orden de cuenta asigna sin que se la pueda leer entera? Las que se leen (`cuentaLeida`) van a `leidas`, como
 * las cuentas `$((…))`. Una sin nombres (`(( 1/0 ))`) no asigna: si falla, la orden sale con error y el renglón sigue.
 */
function ordenQueAsigna(s, leidas) {
  const conSustitucion = /`|\$\((?!\()/.test(s.replace(/\$\(\([^()]*\)\)/g, '0'));
  for (const [p, k] of ordenesDeCuenta(s)) {
    if (k < 0) return true;
    const cruda = s.slice(p + 2, k - 1);
    // una expansión adentro (`(( $(echo D=5) ))`, `(( $1 ))`) se evalúa como cuenta: puede asignar
    if (!/[$`()A-Za-z_]/.test(cruda) && !/(^|[^=!<>])=(?!=)|\+\+|--|<<|>>/.test(cruda)) continue;
    const leida = leidas && !conSustitucion ? cuentaLeida(cruda) : null;
    if (!leida) return true;
    leidas.set(p, { pos: p, ...leida });
  }
  return false;
}

// lo que asigna a la vista una cuenta: `++n`, `--n`, `n++`, `n--`, `n = …`, `n += …` (y los demás `op=`)
const ASIGNA_EN_CUENTA = /(?:\+\+|--)[ \t]*([A-Za-z_][A-Za-z0-9_]*)|([A-Za-z_][A-Za-z0-9_]*)[ \t]*(?:\+\+|--|[-+*/%&|^]?=(?!=))/g;
/**
 * Una cuenta de sólo nombres, números y operadores, sin paréntesis, `$`, comillas, corchetes ni desplazamientos:
 * `{ asigna, usa }`, los nombres que asigna a la vista y todos los que nombra. Cualquier otra forma, `null` («no sé»).
 * Que no asigne nada más depende de lo que valen los que usa: si uno vale un texto (`e='D=0'`), la cuenta lo evalúa y
 * asigna. Eso lo mira `asignaciones`, que sabe qué vale cada uno.
 */
// Una cuenta que no puede fallar si sus nombres valen enteros: `[n op=] término (op término)*`, con términos de un
// nombre (con `++`/`--` a un lado) o un decimal, y sin `/` ni `%` (dividir por cero falla). Lo demás puede fallar
const TERMINO_DE_CUENTA = '(?:(?:\\+\\+|--)?[ \\t]*[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*[ \\t]*(?:\\+\\+|--)?|0|[1-9][0-9]*)';
const CUENTA_QUE_NO_FALLA = new RegExp(`^[ \\t]*(?:[A-Za-z_][A-Za-z0-9_]*[ \\t]*[-+*&|^]?=[ \\t]*)?${TERMINO_DE_CUENTA}(?:[ \\t]*[-+*&|^][ \\t]*${TERMINO_DE_CUENTA})*[ \\t]*$`);
function cuentaLeida(cuenta) {
  if (/[^A-Za-z0-9_ \t+\-*/%&|^!~<>=?:,]/.test(cuenta) || /<<|>>/.test(cuenta)) return null;
  const asigna = [];
  const resto = cuenta.replace(ASIGNA_EN_CUENTA, (m, antes, despues) => { asigna.push(antes || despues); return ' 0 '; });
  if (/(^|[^=!<>])=(?!=)|\+\+|--/.test(resto)) return null;
  return { asigna, usa: [...new Set(cuenta.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [])], segura: CUENTA_QUE_NO_FALLA.test(cuenta) };
}

/**
 * El texto con cada cuenta `$(( … ))` y cada orden de cuenta `(( … ))` en blancos del mismo largo: las posiciones de lo
 * demás no cambian.
 */
function sinCuentas(s) {
  let out = '';
  let desde = 0;
  for (let i = s.indexOf('$(('); i >= 0; i = s.indexOf('$((', desde)) {
    let prof = 0;
    let k = i + 1;
    for (; k < s.length; k++) { if (s[k] === '(') prof++; else if (s[k] === ')' && --prof === 0) break; }
    out += s.slice(desde, i) + ' '.repeat(Math.min(k, s.length - 1) - i + 1);
    desde = k + 1;
  }
  out += s.slice(desde);
  const ordenes = ordenesDeCuenta(out);
  if (!ordenes.length) return out;
  let conOrdenes = '';
  desde = 0;
  for (const [p, k] of ordenes) {
    const fin = k < 0 ? out.length - 1 : k;
    conOrdenes += out.slice(desde, p) + ' '.repeat(fin - p + 1);
    desde = fin + 1;
  }
  return conOrdenes + out.slice(desde);
}

/**
 * Las palabras del texto (cada tramo de letras, números y `_`), en un conjunto. ¿Aparece el nombre `X` suelto en el texto,
 * sin letras, números ni `_` a los lados? Es `palabrasDelTexto(s).has('X')`, en una pasada para todos los nombres. El
 * último texto queda a mano: lo piden varias reglas sobre el mismo comando.
 */
let ultimasPalabras = [null, null];
function palabrasDelTexto(s) {
  if (ultimasPalabras[0] !== s) ultimasPalabras = [s, new Set(s.match(/[A-Za-z0-9_]+/g) || [])];
  return ultimasPalabras[1];
}

/**
 * Las cuentas leídas (`cuentaLeida`) cambian sólo los nombres que asignan si cada nombre que usan vale un entero: su
 * primera asignación del comando está antes de la cuenta, quedó puesta y es un número, y todas las demás son números o
 * una cuenta (`n=$((n+1))`). Entonces los que asignan quedan en «no sé» desde la cuenta, y lo demás se sigue leyendo.
 * Si no, como antes: el comando no se lee (la lista vuelve con `noSe`, y `lecturaDe` no mira ni el ambiente). Devuelve la
 * lista nueva.
 */
function conCuentasLeidas(out, leidas, s) {
  if (!leidas.size) return out;
  // cada vez que un nombre que usan aparece suelto en el comando (fuera de las cuentas, sin `$` ni `{` delante) tiene que
  // ser una asignación que el lector anotó: `n[0]=…`, `export 'n=…'`, `read n`, `printf -v n`, `>x n=…` le ponen un
  // texto que la cuenta evalúa, y el lector no lo ve
  const fuera = sinCuentas(s);
  const anotadas = new Set(out.map((a) => `${a.nombre}\0${a.pos}`));
  // (una sola pasada para todos los nombres: con una búsqueda por nombre, miles de nombres distintos crecían con el
  // cuadrado, T-1312 y T-1539)
  let sueltos = null;
  const sueltoSinAnotar = (nombre) => {
    if (!sueltos) {
      sueltos = new Set();
      for (const m of fuera.matchAll(/(?<![\w$\{])[A-Za-z_]\w*/g)) if (!anotadas.has(`${m[0]}\0${m.index}`)) sueltos.add(m[0]);
    }
    return sueltos.has(nombre);
  };
  // un entero que la cuenta acepta: `08` es un octal inválido, y la cuenta que lo lee falla y saltea su renglón
  const entera = (a) => /^[+-]?(0|[1-9][0-9]*)$/.test(a.valor) || /^\$\(\([^()$`'"]*\)\)$/.test(a.valor);
  // por nombre, una sola pasada: su primera asignación y si todas valen un entero (con un recorrido por cuenta, la
  // lectura crecía al cubo con un contador en cada renglón)
  const porNombre = new Map();
  for (const a of out) {
    const p = porNombre.get(a.nombre);
    if (!p) porNombre.set(a.nombre, { primera: a, enteras: entera(a) });
    else { if (a.pos < p.primera.pos) p.primera = a; if (!entera(a)) p.enteras = false; }
  }
  // un nombre que el shell cambia solo (`$_` es el último argumento del comando anterior; `=~` pone `match` y
  // `BASH_REMATCH`) puede valer un texto que la cuenta evalúa aunque el comando le haya puesto un número. Y el valor
  // tiene que ser un entero que la cuenta acepte: `08` es un octal inválido y la cuenta falla
  // zsh ata variables en minúscula a su par en mayúscula (`path`/`PATH`, `fignore`/`FIGNORE`): si el par aparece en el
  // comando, asignarlo cambia el nombre de la cuenta sin que el lector lo vea (lo mismo pide contadoresSeguros)
  // (con las palabras del comando juntadas una vez: buscar cada nombre en todo el comando crecía con el cuadrado)
  const conGemelo = (nombre) => {
    const otro = nombre === nombre.toLowerCase() ? nombre.toUpperCase() : nombre.toLowerCase();
    return otro !== nombre && palabrasDelTexto(s).has(otro);
  };
  const valen = [...leidas.values()].every((c) => c.usa.every((nombre) => {
    const p = porNombre.get(nombre);
    return !!p && !LOS_PONE_EL_SHELL.has(nombre) && !DEL_SHELL.has(nombre) && !ESPECIALES_DE_ZSH.has(nombre)
      && !conGemelo(nombre) && p.enteras && p.primera.pos < c.pos
      && p.primera.cierta && /^[+-]?(0|[1-9][0-9]*)$/.test(p.primera.valor) && !sueltoSinAnotar(nombre);
  }));
  if (!valen) {
    const todas = out.map(({ nombre, valor, pos }) => ({ nombre, valor, pos, cierta: false }));
    todas.bucles = out.bucles;
    todas.noSe = true;
    return todas;
  }
  const mas = [...leidas.values()].flatMap((c) => c.asigna.map((nombre) => ({ nombre, valor: '', pos: c.pos, cierta: false })));
  // una cuenta que falla (división por cero, sintaxis rota, un nombre que no se puede asignar) corta el resto de su
  // renglón: lo que se asigna después de ella puede no haber corrido. El renglón no se busca (un salto entre comillas o
  // adentro de un `$(…)` no lo termina): cuenta hasta el final del comando, del lado seguro
  // (todos los cortes llegan al final: basta el primero, y no se cruza cada asignación con cada cuenta)
  let corte = Infinity;
  for (const c of leidas.values()) if (!c.segura && c.pos < corte) corte = c.pos;
  const tras = out.map((a) => (a.pos > corte && a.pos < s.length ? { ...a, cierta: false } : a));
  const juntas = [...tras, ...mas].sort((a, b) => a.pos - b.pos);
  juntas.bucles = out.bucles;
  return juntas;
}

// Una cuenta que sólo suma o resta uno a una variable: `++n`, `n++`, `--n`, `n--`.
const CUENTA_CONTADOR = /^[ \t]*(?:(?:\+\+|--)[ \t]*([a-z][a-z0-9]*)|([a-z][a-z0-9]*)[ \t]*(?:\+\+|--))[ \t]*$/;
// Variables de zsh en minúscula que el shell lee o cambia por su cuenta: no valen como contador.
const ESPECIALES_DE_ZSH = new Set(['argv', 'status', 'pipestatus', 'path', 'cdpath', 'fpath', 'manpath', 'mailpath',
  'module_path', 'psvar', 'fignore', 'watch', 'prompt', 'match', 'mbegin', 'mend', 'reply', 'signals', 'options', 'parameters', 'histchars']);
// Las únicas órdenes con las que un contador se acepta: ninguna cambia una variable del shell.
const ORDEN_DE_LA_LISTA = /^(?:echo|cat|mkdir|touch)(?=[ \t]|$)/;

/**
 * Los contadores que se pueden dejar pasar (T-1195): `n=0; …; echo "paso $((++n))"; cat > $SP/a <<EOF`. Una cuenta que
 * asigna deja el comando sin leer porque su variable puede valer otra cuenta (`n='SP=7'` asigna SP al evaluarse) y hay
 * muchas formas de cambiarla sin `n=` (`printf -vn`, `n[0]=`, `\export n=`, `${n::=…}`). Por eso se acepta sólo si el
 * comando entero es una lista cerrada: sentencias separadas por `;` o salto de línea, cada una una asignación sola o una
 * de las órdenes de ORDEN_DE_LA_LISTA (un heredoc, sólo en `cat`: en una orden interna su cuerpo se expande en el shell),
 * sin `$(…)`, comillas invertidas, `&`, `|`, ni `${…}` con `=` o `(`. Y el contador: en minúscula, puesto con
 * `n=<número>` antes de la primera cuenta, toda asignación suya es un número, y no se lo lee con `$n` ni `${n}`.
 * Cualquier otra cosa: el conjunto vacío, y el comando sigue sin leerse.
 */
function contadoresSeguros(s) {
  const nada = new Set();
  if (!s.includes('$((')) return nada;
  if (/`|\$\{[^}]*[=(]|\$\{\(/.test(s)) return nada;
  const f = fueraDeComillas(s);
  if (/[&|`]/.test(f) || /\$\((?!\()/.test(f.replace(/\$\(\([^()]*\)\)/g, '0'))) return nada;
  const asignados = new Map(); // nombre → posición de la primera asignación con número
  const noNumericos = new Set();
  const cierres = [];         // las palabras que cierran los heredocs abiertos: su renglón queda en el texto sin cuerpo
  let pos = 0;
  for (const crudo of f.split(/[;\n]/)) {
    const inicio = pos + (crudo.length - crudo.trimStart().length);
    const desde = pos;
    const crudoReal = s.slice(pos, pos + crudo.length);
    const real = crudoReal.trim();
    pos += crudo.length + 1;
    const st = crudo.trim();
    if (!st) continue;
    // con un heredoc abierto, lo único que puede quedar es su renglón de cierre, y tiene que ser el renglón entero y
    // exacto, como lo pide el shell (con `<<-`, sólo tabs adelante). Si no, este lector y el de heredocs no cerraron en
    // el mismo lugar: lo que sigue podría ser cuerpo
    if (cierres.length) {
      const [palabra, conGuion] = cierres[0];
      const renglonEntero = (desde === 0 || s[desde - 1] === '\n') && (pos - 1 >= s.length || s[pos - 1] === '\n');
      const exacto = conGuion ? new RegExp(`^\\t*${palabra}$`).test(crudoReal) : crudoReal === palabra;
      if (!renglonEntero || !exacto) return nada;
      cierres.shift();
      continue;
    }
    const asig = /^([A-Za-z_][A-Za-z0-9_]*)=((?:"[^"]*"|'[^']*'|[^\s"'])*)$/.exec(st);
    if (asig) {
      if (/^[0-9]+$/.test(asig[2])) { if (!asignados.has(asig[1])) asignados.set(asig[1], inicio); } else noNumericos.add(asig[1]);
      continue;
    }
    if (!ORDEN_DE_LA_LISTA.test(st)) return nada;
    if (!st.includes('<<')) continue;
    if (!/^cat(?=[ \t]|$)/.test(st)) return nada;
    // un delimitador que no es una palabra limpia (`<<n=0`) no se saltea: su renglón de cierre se leería como asignación
    const delims = [...real.matchAll(/<<(-?)[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2(?=[\s;>]|$)/g)];
    if (delims.length !== (real.match(/<</g) || []).length) return nada;
    for (const m of delims) cierres.push([m[3], m[1] === '-']);
  }
  if (cierres.length) return nada;
  const out = new Set();
  // los nombres que se leen con `$n` o `${n}` y las palabras del comando, en una pasada: con una búsqueda por nombre en
  // todo el comando, miles de contadores distintos crecían con el cuadrado (T-1539)
  const leidos = new Set(Array.from(s.matchAll(/\$\{?([A-Za-z0-9_]+)/g), (m) => m[1]));
  const palabras = palabrasDelTexto(s);
  for (let i = s.indexOf('$(('); i >= 0; i = s.indexOf('$((', i + 3)) {
    const fin = s.indexOf('))', i + 3);
    if (fin < 0) return nada;
    const m = CUENTA_CONTADOR.exec(s.slice(i + 3, fin));
    if (!m) continue;
    const n = m[1] || m[2];
    if (ESPECIALES_DE_ZSH.has(n) || noNumericos.has(n) || !asignados.has(n) || asignados.get(n) > i) return nada;
    if (out.has(n)) continue;
    if (leidos.has(n)) return nada;
    // zsh ata variables en minúscula a su par en mayúscula (`path`/`PATH`, `fignore`/`FIGNORE`, `watch`/`WATCH`):
    // asignar el par cambia el contador sin `n=`
    if (palabras.has(n.toUpperCase())) return nada;
    out.add(n);
  }
  return out;
}

/**
 * ¿El texto tiene un `printf -v` armado por el shell (T-1359)? Ver `noSeLee`. Del lado seguro, por palabra (fuera de
 * las comillas, con su contenido vaciado; las asignaciones `NOMBRE=…` no cuentan):
 * - el nombre de un comando con una expansión, comillas, escapes o llaves (`$P -vD`, `pr$()intf`, `$'\x70rintf'`,
 *   `"$p"intf`, `pri{n,}tf`, `pr<()intf`): el shell lo arma y puede ser `printf`. También detrás de palabras clave
 *   (`if`, `then`, `while`), asignaciones y envoltorios (`command builtin …`);
 * - un `printf` (cualquiera del comando) con un `$`, unas llaves, comillas invertidas o comodines en su sentencia
 *   (`printf $P D`, `printf -[v]D`).
 * Los comodines en el nombre (`pr?ntf`) también: pueden dar con un archivo `printf` de la carpeta.
 */
const ENVOLTORIOS_DE_COMANDO = new Set(['builtin', 'command', 'env', 'exec', 'nohup', 'sudo', 'nice', 'time', 'if', 'then', 'do', 'else', 'elif',
  'while', 'until', '!', '{', '(']);
// el mismo texto se juzga varias veces por destino: la última respuesta queda a mano
let ultimoArmado = [null, false];
function printfArmado(s) {
  const t = String(s);
  if (ultimoArmado[0] === t) return ultimoArmado[1];
  const r = juzgarArmado(t);
  ultimoArmado = [t, r];
  return r;
}
// Lo que un nombre de comando armado puede valer sin ser el `printf` del shell (#2957: con cualquier variable en el
// nombre, `./$D/x.js` o `$N $F`, el lector dejaba de leer y el freno de guiones no veía el guion que corre):
// - una ruta (un `/` escrito afuera de la expansión): corre un archivo, nunca el `printf` del shell;
// - `$NOMBRE` asignado una sola vez, en una sentencia propia al principio del comando (sin `&&`, `||`, bloques ni
//   subshells antes), antes de usarlo y fuera de un `for`/`select`, con un programa escrito tal cual
//   (`N=node`, `N=/usr/bin/node`) o lo que imprime `command -v`/`which` de uno (`N=$(command -v node)`): una ruta, el
//   nombre, o `alias …`. Nunca uno de los que asignan (`printf`, `builtin`, `eval`, …).
const PROGRAMAS_QUE_ASIGNAN = new Set(['printf', 'builtin', 'command', 'eval', 'exec', 'source', '.', 'read', 'readarray', 'mapfile',
  'declare', 'typeset', 'local', 'export', 'readonly', 'let', 'unset', 'getopts', 'trap', 'set', 'env', 'sudo', 'xargs', 'enable']);
function nombreQueNoEsPrintf(t, palabra) {
  // con `IFS` tocado, la partición de una expansión no se sabe (`IFS=+; N=printf+-vD`)
  // (y el `print -v` de zsh asigna sin la forma `N=`)
  if (/IFS|\bprint\b/.test(t)) return false;
  // la ruta: letras simples y variables, con un `/` escrito antes de la primera expansión (el primer campo empieza
  // con lo escrito, que no se parte). Sin llaves, escapes, comillas ni comodines: `{pr\intf,-vD,/etc}` es `printf`
  // (en dos pasos lineales: con una sola expresión, `$A0$A0…` la volvía exponencial)
  const primeraExpansion = palabra.indexOf('$');
  if (primeraExpansion > 0 && palabra.slice(0, primeraExpansion).includes('/')
    && /^[A-Za-z0-9_.\/-]*$/.test(palabra.replace(/\$(?:#|[A-Za-z_]\w*)/g, ''))) return true;
  const v = /^\$([A-Za-z_]\w*)$/.exec(palabra);
  if (!v) return false;
  const nombre = v[1];
  // sin lo que va entre comillas ni los comentarios: ahí un `N=node` no asigna
  t = t.replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"|`[^`]*`/g, '""').replace(/(^|[\s;&|])#.*$/gm, '$1');
  const asignaciones = [...t.matchAll(new RegExp(`(?<![\\w$\\]])${nombre}(?:\\[[^\\]]*\\])?\\+?=`, 'g'))];
  if (asignaciones.length !== 1 || new RegExp(`\\b(?:for|select)\\s+${nombre}\\b`).test(t)) return false;
  const pos = asignaciones[0].index;
  const antes = t.slice(0, pos);
  if (!/(?:^|[;\n])[ \t]*$/.test(antes) || /[&|(){}`]|\b(?:if|then|else|elif|case|while|until|for|select|do|function)\b/.test(antes)) return false;
  const uso = t.indexOf(`$${nombre}`);
  if (uso < pos) return false;
  const m = /^=(?:([A-Za-z0-9_.\/-]+)|\$\((?:command[ \t]+-v|which)[ \t]+([A-Za-z0-9_.-]+)\))[ \t]*(?:;|\n|$)/.exec(t.slice(pos + nombre.length));
  if (!m) return false;
  const programa = m[1] || m[2];
  if (programa.startsWith('-')) return false;
  return !PROGRAMAS_QUE_ASIGNAN.has(programa.split('/').pop());
}

// las redirecciones de una sentencia con su destino (`> $D/f`, `2>>"$L"`, `>|x`), sin las sustituciones de proceso
const REDIRECCION_CON_DESTINO = /\d*(?:>>?\|?|<>|<(?!<))(?!\()[ \t]*[^\s;&|<>()]+/g;
function sinRedirecciones(sentencia) {
  return String(sentencia).replace(REDIRECCION_CON_DESTINO, ' ');
}

// ── El primer argumento de un `printf` armado por el shell (T-1818) ──────────────────────────────────────────────────
// `V=-vD; printf "$V" /etc` asigna `D` igual que `printf -vD /etc`: el primer argumento sale de una expansión y puede
// valer la opción `-v`. Las otras reglas vacían las comillas y no lo ven. Acá se lee el comando como el shell: las
// comillas, las sustituciones anidadas (con sus propias comillas y blancos), las barras y las redirecciones (pegadas o
// no). Si algo no cierra, no se sabe: frena.

// Dónde termina lo que abre en `j - 1`: unas comillas dobles (`"`), unas invertidas (`` ` ``), una sustitución (`)`)
// o unas llaves (`}`). -1 si no cierra.
function finDe(t, j, cierre) {
  let hondo = 0;
  while (j < t.length) {
    const c = t[j];
    if (c === '\\') { j += 2; continue; }
    if (cierre === '`') { if (c === '`') return j + 1; j++; continue; }
    if (cierre === '"') {
      if (c === '"') return j + 1;
      if (c === '`') j = finDe(t, j + 1, '`');
      else if (c === '$' && (t[j + 1] === '(' || t[j + 1] === '{')) j = finDe(t, j + 2, t[j + 1] === '(' ? ')' : '}');
      else j++;
      if (j < 0) return -1;
      continue;
    }
    // `)` o `}`: con su anidamiento y las comillas de adentro
    if (c === "'") { j = t.indexOf("'", j + 1); if (j < 0) return -1; j++; continue; }
    if (c === '"') j = finDe(t, j + 1, '"');
    else if (c === '`') j = finDe(t, j + 1, '`');
    else if (c === '$' && t[j + 1] === '{' && cierre === ')') j = finDe(t, j + 2, '}');
    else {
      if (c === (cierre === ')' ? '(' : '{')) hondo++;
      else if (c === cierre) { if (hondo === 0) return j + 1; hondo--; }
      j++;
    }
    if (j < 0) return -1;
  }
  return -1;
}

// (con las de zsh que terminan en `|` o `&`: `>&|`, `>>|`, `&>|`, `>>&`, `>>&|`)
const OPERADORES = '<<<|<<-|<<|<>|<&|>>&\\||>>&|>>\\||&>>\\||&>>|&>\\||&>|>&\\||>&|>>|>\\||<|>';
const ANSI_C_EN_SU_LUGAR = /\$'(?:\\[\s\S]|[^'\\])*'/y;
const OPERADOR_DE_REDIRECCION = new RegExp(`^(?:${OPERADORES})`);
const ES_REDIRECCION = new RegExp(`^\\d*(?:${OPERADORES})$`);
// El texto en comandos y cada comando en sus palabras crudas (con sus comillas), con cada redirección en una palabra
// propia y su destino en la siguiente. null si unas comillas o una sustitución no cierran.
function comandosCrudos(t) {
  const comandos = [];
  let pal = [];
  let w = null;
  const fin = () => { if (w !== null) { pal.push(w); w = null; } };
  const corta = () => { fin(); if (pal.length) comandos.push(pal); pal = []; };
  for (let i = 0; i < t.length;) {
    const c = t[i];
    let hasta = -1;
    if (c === ' ' || c === '\t') { fin(); i++; continue; }
    if (c === '\n' || c === ';' || c === '|' || (c === '&' && t[i + 1] !== '>')) { corta(); i++; continue; }
    if (c === '#' && w === null) { const nl = t.indexOf('\n', i); i = nl < 0 ? t.length : nl; continue; }
    if ((c === '<' || c === '>') && t[i + 1] === '(') hasta = finDe(t, i + 2, ')');
    else if (c === '<' || c === '>' || c === '&') {
      // `2>x`: los dígitos pegados delante son el número del archivo
      const fd = w !== null && /^\d+$/.test(w) ? w : '';
      if (fd) w = null; else fin();
      const op = OPERADOR_DE_REDIRECCION.exec(t.slice(i, i + 4))[0];
      pal.push(fd + op);
      i += op.length;
      continue;
    } else if (c === "'") hasta = t.indexOf("'", i + 1) < 0 ? -1 : t.indexOf("'", i + 1) + 1;
    else if (c === '"') hasta = finDe(t, i + 1, '"');
    else if (c === '`') hasta = finDe(t, i + 1, '`');
    else if (c === '$' && (t[i + 1] === '(' || t[i + 1] === '{')) hasta = finDe(t, i + 2, t[i + 1] === '(' ? ')' : '}');
    else if (c === '$' && t[i + 1] === "'") { ANSI_C_EN_SU_LUGAR.lastIndex = i; const m = ANSI_C_EN_SU_LUGAR.exec(t); hasta = m ? i + m[0].length : -1; }
    else if (c === '\\') hasta = Math.min(i + 2, t.length);
    else hasta = i + 1;
    if (hasta < 0) return null;
    w = (w || '') + t.slice(i, hasta);
    i = hasta;
  }
  corta();
  return comandos;
}

// lo que va delante del nombre del comando sin serlo (con los de zsh: `noglob`, `nocorrect`, `-`, `repeat N`)
const ANTES_DEL_COMANDO = new Set([...ENVOLTORIOS_DE_COMANDO, 'noglob', 'nocorrect', '-', 'coproc']);
// una expansión simple entre comillas dobles: `$NOMBRE` o `${NOMBRE}`, que siempre da una sola palabra
const EXPANSION_SIMPLE = /\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\})/g;

// una palabra hecha sólo de textos entre comillas dobles con expansiones simples adentro y de letras escritas afuera
// (sin barras, comodines ni otras expansiones): siempre da una sola palabra, y lo que no es expansión vale su texto.
// Un recorrido a mano, lineal: con una expresión, `"$A0$A0…` se puede partir de muchas formas (`$A0` o `$A` y `0`)
const NOMBRE_EN_SU_LUGAR = /[A-Za-z_]\w*|\{[A-Za-z_]\w*\}/y;
function esPalabraSimple(w) {
  if (!w) return false;
  for (let i = 0; i < w.length;) {
    if (w[i] !== '"') {
      if (!/[A-Za-z0-9_%.\/:@+,=-]/.test(w[i])) return false;
      i++;
      continue;
    }
    for (i++; ; i++) {
      if (i >= w.length) return false;
      const c = w[i];
      if (c === '"') { i++; break; }
      if (c === '`') return false;
      if (c === '\\') { i++; continue; }
      if (c !== '$') continue;
      NOMBRE_EN_SU_LUGAR.lastIndex = i + 1;
      const nombre = NOMBRE_EN_SU_LUGAR.exec(w);
      if (!nombre) return false;
      i += nombre[0].length;
    }
  }
  return true;
}

// ¿La palabra cruda tiene una expansión? Fuera de las comillas simples, que valen su texto (`'kill -9 $$'`); un `$'…'`
// sí cuenta (sus escapes arman el texto).
function expandeAlgo(w) {
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    if (c === '\\') i++;
    else if (c === '$' || c === '`') return true;
    else if (c === "'") { i = w.indexOf("'", i + 1); if (i < 0) return true; } else if (c === '"') {
      for (i++; i < w.length && w[i] !== '"'; i++) { if (w[i] === '\\') i++; else if (w[i] === '$' || w[i] === '`') return true; }
    }
  }
  return false;
}

// ¿Puede esta palabra cruda, primer argumento de un `printf` con `otros` argumentos detrás, valer su opción `-v`?
// Del lado seguro: sí, si tiene una expansión o empieza con una tilde, salvo que
// - empiece con algo escrito que no es un guion (`"Hola $V"`, `%s$V`): la palabra no empieza con `-`;
// - sea una palabra simple (ver esPalabraSimple) y el único argumento (`printf "$MSG"`): sin el formato detrás, el
//   `printf` de bash y el de zsh no asignan;
// - sea una palabra simple y lo de detrás de la última expansión no pueda cerrar un nombre (`"$MSG\n"`, `"$D"/x`:
//   `D\n` y `D/x` no son nombres, el shell no asigna). Lo pegado a la expansión no puede ser un `:` ni un `[` (en zsh,
//   `"$V:h"` y `"$V[1]"` la cambian);
// - sea una tilde con una barra detrás (`~/x`, `~+/x`), sin expansiones, por lo mismo.
function puedeSerMenosV(w, otros) {
  if (!expandeAlgo(w) && !w.startsWith('~')) return false;
  // lo primero escrito, afuera o al principio de unas comillas (`"[%s] $V"`, `'#!/bin/sh'"$V"`, `'x'"$V"`)
  const [, comilla, primera] = /^(["']?)([\s\S]?)/.exec(w);
  if (comilla === "'" ? !/['-]/.test(primera) : comilla === '"' ? !/["\-$`\\]/.test(primera) : /[A-Za-z0-9_%.\/:@+,=]/.test(primera)) return false;
  if (/^~[\w+-]*\/[^$`]*$/.test(w)) return w.endsWith(']');
  if (!esPalabraSimple(w)) return true;
  if (otros === 0) return false;
  const plano = w.replace(/\\[\s\S]/g, '%').replace(/"/g, '');
  const ultima = [...plano.matchAll(EXPANSION_SIMPLE)].pop();
  if (!ultima) return false;
  const cola = plano.slice(ultima.index + ultima[0].length);
  return !(cola && !/^[:[]/.test(cola) && /\W/.test(cola) && !cola.endsWith(']'));
}

function printfConPrimerArgumentoArmado(t) {
  if (!/p\W*r\W*i\W*n\W*t\W*f/.test(t)) return false;
  const comandos = comandosCrudos(t);
  if (!comandos) return true;
  const esAsignacion = (w) => /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/.test(w);
  // el nombre del comando, desde `i`: detrás de envoltorios, asignaciones y redirecciones. `\printf` y `p"r"intf` son
  // `printf` para el shell
  const comandoDesde = (pal, i) => {
    let trasEnvoltorio = false;
    while (i < pal.length) {
      const w = pal[i];
      if (ANTES_DEL_COMANDO.has(w)) { trasEnvoltorio = true; i++; } else if (w === 'repeat' || ES_REDIRECCION.test(w)) i += 2;
      else if (esAsignacion(w) || (trasEnvoltorio && /^-/.test(w))) i++;
      else break;
    }
    return i < pal.length && pal[i].replace(/["'\\]/g, '') === 'printf' ? i : -1;
  };
  for (const pal of comandos) {
    // el comando de la sentencia, y el que sigue a lo que cierra una condición o una lista (las formas cortas de zsh:
    // `for x (a) builtin printf …`, `if [[ … ]] printf …`)
    const desde = [0];
    for (let j = 0; j < pal.length; j++) if (/(?:\)|\]\]|\})$/.test(pal[j])) desde.push(j + 1);
    for (const inicio of desde) {
      const j = comandoDesde(pal, inicio);
      if (j < 0) continue;
      const args = [];
      for (let k = j + 1; k < pal.length; k++) { if (ES_REDIRECCION.test(pal[k])) k++; else args.push(pal[k]); }
      if (args.length && puedeSerMenosV(args[0], args.length - 1)) return true;
    }
  }
  return false;
}

function juzgarArmado(t) {
  if (printfConPrimerArgumentoArmado(t)) return true;
  if (!/[$`{\\'"<>?*[]/.test(t)) return false;
  // fuera de las comillas (vaciadas) y con cada `$(…)`, `${…}` o `` `…` `` en una sola palabra: `X=$(echo a b) cmd`
  // sigue siendo una asignación y su comando
  let afuera = t.replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"|`[^`]*`/g, (q) => `${q[0]}${q[0]}`);
  // (la marca `$#` no es un nombre: no se confunde con una variable del comando)
  for (let k = 0; k < 4 && /\$[({]/.test(afuera); k++) afuera = afuera.replace(/\$\([^()]*\)|\$\{[^{}]*\}/g, '$#');
  // los `&` de una redirección (`2>&1`, `&>`) no cortan la sentencia
  afuera = afuera.replace(/([<>])&|&(>)/g, '$1$2');
  const esAsignacion = (w) => /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/.test(w);
  for (const tramo of afuera.split(/[;&|\n]+/)) {
    const pal = tramo.trim().split(/\s+/);
    let i = 0;
    let trasEnvoltorio = false;
    // detrás de un `$N` vacío, `A=1` ya no es una asignación: es el comando
    let trasVacio = false;
    for (;;) {
      while (i < pal.length) {
        const w = pal[i];
        if (ENVOLTORIOS_DE_COMANDO.has(w)) trasEnvoltorio = true;
        else if (/^\d*[<>]+$/.test(w)) i++; // la redirección suelta se lleva su destino
        else if (!(/^\d*[<>]/.test(w) || (!trasVacio && esAsignacion(w)) || (trasEnvoltorio && /^-/.test(w)))) break;
        i++;
      }
      if (i >= pal.length || !/[$`'"\\{<?*[]/.test(pal[i])) break;
      if (!nombreQueNoEsPrintf(t, pal[i])) return true;
      // un `$N` aceptado puede quedar vacío (`command -v` de algo que no existe): entonces el comando es lo que sigue,
      // con sus redirecciones y envoltorios, que se juzga igual
      if (!/^\$[A-Za-z_]\w*$/.test(pal[i])) break;
      i++;
      trasEnvoltorio = false;
      trasVacio = true;
    }
  }
  if (!/p\W*r\W*i\W*n\W*t\W*f/.test(t)) return false;
  // el destino de una redirección (`printf x > $D/f`) no es un argumento: el shell no lo parte en palabras ni lo pasa a
  // `printf`. Se saca sólo la redirección con su destino; lo que sigue detrás sigue siendo argumento
  for (const m of afuera.matchAll(/(?:^|[^\w-])printf(?![\w-])[^;&|\n]*/g)) if (/[$`{?*[]/.test(sinRedirecciones(m[0]))) return true;
  return false;
}

// Las palabras que no son el nombre de un comando que corre: detrás de ellas, `NOMBRE[…]=…` puede asignar (con las de
// zsh: `repeat 1 D[1]=…`, `integer D[1]=…`)
const NO_SON_UN_COMANDO = new Set(['if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'for', 'in', 'case', 'esac',
  'select', 'function', 'time', 'coproc', 'export', 'declare', 'typeset', 'local', 'readonly', 'eval', 'builtin', 'command',
  'exec', 'noglob', 'nocorrect', '-', 'repeat', 'integer', 'float', 'private', 'emulate']);
/**
 * ¿Hay una palabra `NOMBRE[…]=…` (o `+=`) que puede asignar? Sobre el texto crudo, del lado seguro: cualquiera, salvo la
 * que es el argumento de un comando (`curl -d user[name]=bob`, T-1394). Es argumento sólo si su sentencia (desde el
 * último `;`, `&`, `|` o salto de línea) arranca con el nombre de un comando escrito tal cual, y hasta la palabra no hay
 * nada que esconda otra sentencia (`(`, `)`, `{`, `}`, `$`, comillas invertidas, barras) ni comillas sin cerrar. Si las
 * comillas no se leen bien (el separador estaba entre comillas), la palabra también queda entre comillas: no asigna.
 * Lineal: una pasada por el texto, la primera palabra de cada sentencia se lee una vez.
 */
function subindiceQueAsigna(s) {
  const ultimo = Math.max(s.lastIndexOf(']='), s.lastIndexOf(']+='));
  if (ultimo < 0) return false;
  let j = 0;
  let inicio = 0;
  let comilla = null;
  let raro = false;
  let primera = null;   // [inicio de la sentencia, dónde empieza su primera palabra, la palabra]
  for (const m of s.matchAll(/(^|[\s;&|(!{`])([A-Za-z_][A-Za-z0-9_]*)\[/g)) {
    const pos = m.index + m[1].length;
    if (pos > ultimo) break;
    for (; j < pos; j++) {
      const c = s[j];
      // `>|` y `>&|` (pisar un archivo) no cortan la sentencia, y quedan dudosos; `>&1`, `<&-` y `&>` son
      // redirecciones. Un `>&` con otra cosa detrás también es dudoso: en zsh, `<1-5>&` es un comodín y un `&` que manda
      // a segundo plano
      const trasRedireccion = s[j - 1] === '>' || s[j - 1] === '<' || (s[j - 1] === '&' && (s[j - 2] === '>' || s[j - 2] === '<'));
      const redireccion = (c === '|' && trasRedireccion) || (c === '&' && (trasRedireccion || s[j + 1] === '>'));
      if (!redireccion && (c === ';' || c === '|' || c === '\n' || c === '&')) {
        inicio = j + 1; comilla = null; raro = s[j - 1] === '\\'; continue;
      }
      if (c === '|' && redireccion) raro = true;
      if (c === '&' && trasRedireccion && !/[0-9-]/.test(s[j + 1] || '')) raro = true;
      if (/[()`{}$\\]/.test(c)) raro = true;
      else if (comilla) { if (c === comilla) comilla = null; } else if (c === '"' || c === "'") comilla = c;
    }
    if (raro || comilla) return true;
    if (!primera || primera[0] !== inicio) {
      const p = /[ \t]*(\S*)/y;
      p.lastIndex = inicio;
      const w = p.exec(s);
      primera = [inicio, inicio + w[0].length - w[1].length, w[1]];
    }
    if (primera[1] >= pos || !/^[A-Za-z0-9_./-]+$/.test(primera[2]) || NO_SON_UN_COMANDO.has(primera[2])) return true;
  }
  return false;
}

// una palabra escrita tal cual, sin comillas ni barras ya: sin expansiones, llaves, comodines ni tilde, que no empieza
// con un guion ni tiene un valor que empieza con guion detrás de un `=`. El shell la pasa como está: un `-v` en el medio
// no la vuelve la opción de `printf`. La asignación con un valor así (`V=-vD`) sigue contando: llega a un `printf "$V"`
const PALABRA_TAL_CUAL = /^(?![^=]*=-)[A-Za-z0-9_./:@%+][A-Za-z0-9_./:@%+=-]*$/;

/**
 * ¿El lector no puede decir nada seguro de las variables de este comando? Con `leidas` (un Map), las cuentas que se
 * leen enteras no lo deciden: quedan ahí para `conCuentasLeidas`.
 */
function noSeLee(s, sinCierre = false, leidas = null) {
  if (sinCierre || ilegible(s)) return true;
  // una barra invertida pegada a un salto de línea: como continuación junta palabras (`D\<salto>=src` es `D=src`,
  // `echo y\<salto>done` no cierra el bucle), y escapada (`\\<salto>`) el salto corta la sentencia. El lector no cuenta
  // barras: cualquiera de las dos deja el comando sin leer
  if (/\\\n/.test(s)) return true;
  // una asignación con subíndice (`D[0]=…`, `D[a[0]]=…`, con blancos, saltos o separadores en el corchete): el lector no
  // sigue lo que bash asigna en la misma sentencia (`D[0]=1 E=/etc`). Ninguna asignación del comando es segura. Se mira
  // fuera de las comillas: adentro de unas comillas no hay una sentencia del shell actual (el código de un
  // `python3 -c "d['k']='v'"` no asigna nada), y lo que corre entre comillas invertidas va en un subshell. Las comillas
  // escapadas o sin cerrar ya las frenó `ilegible`. El `eval` o el `declare` que asignan un texto los mira
  // `ORDENES_QUE_ASIGNAN`, y los `${…=…}`, `asignaEnLlaves`, sobre el texto crudo. Si unas comillas tienen adentro un
  // `$(…)` o comillas invertidas con otras comillas o sin cerrar (`X="$(echo 'a"b')"`), el blanqueo de las comillas no
  // sigue al shell: se mira el texto crudo
  if (subindiceQueAsigna(comillasQueSeLeen(s) ? fueraDeComillas(s, true) : s)) return true;
  // una asignación de arreglo entera (`D=(/etc)`, `D=([0]=/etc)`): `$D` vale su primer elemento, que el lector no lee
  // y en zsh, `set -A D /etc` y `${(A)D::=/etc}` (la forma con `::=` asigna siempre, con o sin banderas)
  if (/(^|[\s;&|(!{`])[A-Za-z_][A-Za-z0-9_]*\+?=\(/.test(s) || /(^|[\s;&|(!{`])set\s+[-+][A-Za-z]*A/.test(s)) return true;
  // `printf -v` en cualquiera de sus formas (escapado o entre comillas, `$'-vD'`, con una redirección antes, entre llaves,
  // el nombre pegado con un subíndice): sin comillas ni barras, un `printf` con un `-v` en cualquier lugar después, del
  // lado seguro (en búsquedas lineales). No cuenta el `-v` adentro de una palabra escrita tal cual que no empieza con un
  // guion (`/tmp/t85-vAdY/x`, `mi-venv`): esa palabra vale su texto, y no es una opción. Sí cuenta en cualquier palabra
  // con una expansión, llaves, comodines o un `$'…'` (`$X-vD`, `{a,-vD}`, `$'-vD'`), que pueden dejar el `-v` al principio
  const sinComillasNiBarras = /p\W*r\W*i\W*n\W*t\W*f/.test(s) ? s.replace(/["'\\]/g, '') : '';
  const conPrintf = sinComillasNiBarras.search(/(^|[^\w-])printf(?![\w-])/);
  if (conPrintf >= 0 && sinComillasNiBarras.includes('-v', conPrintf)
    && sinComillasNiBarras.slice(conPrintf).split(/[\s;&|()<>]+/).some((w) => w.includes('-v') && !PALABRA_TAL_CUAL.test(w))) return true;
  // las formas armadas de `printf -v` (T-1359): el nombre o la opción los arma el shell y el lector no los ve. Con los
  // escapes de `$'…'` decodificados (`$'\x2dvD'`, `$'\x70rintf'`), las llaves con su primera alternativa (`-{v,}D`,
  // `pri{n,}tf`) y sin las expansiones (`pr$()intf`, `-$x`, `pr${x}intf`): un `printf` con un `-v` después, o con un `$`
  // en su sentencia (`printf $P D`), asigna
  if (printfArmado(s)) return true;
  // sobre el texto CRUDO: estas dos asignan en el shell actual aunque vayan entre comillas dobles
  // `${D:=…}`, `${D[0]:=…}` y `${(A)D::=…}` (con subíndice o banderas también asignan a `$D`), además de lo que mira
  // `asignaEnLlaves`
  const contadores = contadoresSeguros(s);
  if (aritmeticaQueAsigna(s, leidas, contadores, true) || asignaEnLlaves(sinComillasSimples(s))
    || /\$\{(?:\([^)]*\))?[A-Za-z_][A-Za-z0-9_]*(?:\[[^}]*\])?:{0,2}=/.test(s)) return true;
  const f = fueraDeComillas(s);
  return /<<</.test(f)                                   // here-string
    || aritmeticaQueAsigna(f, leidas && new Map(), contadores, true) // aritmética que asigna
    || /(^|[\s;&|(])[{}](?=\s|;|$)/.test(f)              // llaves: bloque o cuerpo de función
    || /\b[A-Za-z_][A-Za-z0-9_]*[ \t]*\([ \t]*\)/.test(f) // definición de función
    || /(^|[\s;&|(])function\s+[A-Za-z_]/.test(f)
    || /(^|[\s;&|(])(select|case)\s/.test(f)            // select y case reasignan
    // un `for` se lee sólo con la forma `for NOMBRE …`: su variable queda en «no sé» (`asignaciones`). `for ((…))`, o
    // un `for` sin nombre detrás, no
    || /(^|[\s;&|(])for(?![ \t]+[A-Za-z_][A-Za-z0-9_]*(?=[\s;]|$))(?=[\s(;]|$)/.test(f)
    || /(^|[\s;&|(])[A-Za-z_][A-Za-z0-9_]*\+=/.test(f)   // VAR+=…
    || ORDENES_QUE_ASIGNAN.test(f)
    || PUNTO_COMO_SOURCE.test(f);
}

/**
 * Las asignaciones que el shell deja puestas, en orden: `[{ nombre, valor, pos, cierta }]`.
 * `cierta: false` = puede no haber quedado puesta (la variable pasa a «no sé» desde ahí). Una pasada, lineal.
 */
// Las del último comando: el freno las pide una vez por destino, y con un contador por renglón leerlas cada vez crecía con
// el cuadrado del largo. Dependen sólo del texto; quien las recibe se lleva una copia, que puede cambiar
let ultimasAsignaciones = null;
function asignacionesLeidas(cmd) {
  if (!ultimasAsignaciones || ultimasAsignaciones.cmd !== cmd) ultimasAsignaciones = { cmd, out: asignacionesDelTexto(cmd) };
  return ultimasAsignaciones;
}
function asignaciones(cmd) {
  const copia = asignacionesPropias(cmd);
  if (lecturaDoble) lecturaDoble.alAsignar(cmd, copia);
  return copia;
}

function asignacionesPropias(cmd) {
  const o = asignacionesLeidas(cmd).out;
  const copia = o.map(({ valores, hasta, ...a }) => a);
  copia.bucles = o.bucles;
  if (o.noSe) copia.noSe = true;
  return copia;
}

// La lectura doble (lib/command-vars-dual.js): apagada salvo que el freno, corriendo como gancho, la prenda con el
// comando del evento y el lector común que ya cargó. `activarLecturaDoble(null)` la apaga.
let lecturaDoble = null;
function activarLecturaDoble(opciones) {
  if (!opciones) {
    if (lecturaDoble) lecturaDoble.apagar();
    lecturaDoble = null;
    return false;
  }
  const dual = require('./command-vars-dual.js');
  const prendida = dual.activar(opciones, { analizarHeredocs, expandirEn, contextoDe, lecturaDe, posicionesEn, fueraDeComillas, sinComillasSimples, sinSubcomandos });
  lecturaDoble = prendida ? dual : null;
  return prendida;
}

// Una redirección con su destino (`>s`, `2>&1`, `>|"s p"`, `&>>f`, `{fd}>f`, `<<EOF`): dónde termina, o -1 si en `i` no
// hay una. `<(…)` y `>(…)` no son redirecciones: son palabras
const REDIRECCION_EN = /(?:[0-9]+|\{[A-Za-z_][A-Za-z0-9_]*\})?(?:&>>|&>|>>|>\||>&\|?|<&|<>|<<<|<<-?|>|<)(?!\()[ \t]*/y;
function redireccionEn(s, i) {
  REDIRECCION_EN.lastIndex = i;
  const m = REDIRECCION_EN.exec(s);
  if (!m) return -1;
  const desde = i + m[0].length;
  const k = finDePalabra(s, desde);
  return k < 0 ? SIN_CIERRE : (k > desde ? k : -1);
}
const SIN_CIERRE = -2;

// Dónde termina la palabra del shell que empieza en `k`: sigue las comillas, la barra y lo que abren `$(`, `$((`, `${`,
// `<(`, `>(`, `=(` hasta su cierre (`>$(x) E=…`, `< <(true) E=…`, `repeat $((1)) E=…`). SIN_CIERRE si algo no cierra
function finDePalabra(s, k) {
  let hondo = 0;
  for (; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\') { k++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { const fin = s.indexOf(ch, k + 1); if (fin < 0) return SIN_CIERRE; k = fin; continue; }
    if (hondo) { if (ch === '(' || ch === '{') hondo++; else if (ch === ')' || ch === '}') hondo--; continue; }
    if ((ch === '$' && (s[k + 1] === '(' || s[k + 1] === '{')) || ('<>='.includes(ch) && s[k + 1] === '(')) { hondo = 1; k++; continue; }
    if (/[\s;&|()<>]/.test(ch)) break;
  }
  return hondo ? SIN_CIERRE : k;
}

// La lista de un `for` escrita con palabras literales, desde detrás del nombre hasta su `do`: sin comillas, variables,
// comodines, llaves, `~` ni `=`, que el shell cambia antes de asignarlas, y sin un guion adelante, que las haría opciones
const LISTA_LITERAL = /^[ \t]+in((?:[ \t]+[A-Za-z0-9_./@%+,:][A-Za-z0-9_./@%+,:-]*)+)[ \t]*[;\n][ \t\n]*do(?=\s)/;
const LARGO_DE_LISTA = 2000;
// el `.` que carga otro guion, detrás de cualquier separador o palabra (`do . ./x.sh`), también entre comillas; el de
// `find .` es una carpeta
const PUNTO_EN_CUALQUIER_LADO = /(?<!\bfind[ \t]{0,8})(?:^|[\s;&|(){}])['"\\]?\.['"]?[ \t]+[^\s;&|()>]/;
// las que el shell cambia solo y no están en las otras listas
const CAMBIAN_SOLAS = new Set(['LINES', 'COLUMNS', 'COPROC', 'dirstack']);
/**
 * ¿Los valores de la lista de un `for NOMBRE` se pueden usar en este comando? Devuelve la pregunta, por nombre. No, si algo
 * más puede darle otro valor a la variable o partirla: la mantiene el shell (`PWD`, `_`), su nombre suelto en otro lugar
 * (`print -v f`, `wait -p f`, otra variable del mismo `for`), pegado a una opción que nombra variables (`-vf`), un guion
 * cargado con `.`, o un `IFS`. Tampoco con un `${` que no sea `${NOMBRE}`: el texto de adentro puede parecer un bucle que
 * el shell no corre. Una pasada para todos los nombres.
 */
function listasConfiables(s) {
  if (/\$\{(?![A-Za-z_][A-Za-z0-9_]*\})/.test(s) || PUNTO_EN_CUALQUIER_LADO.test(s) || palabrasDelTexto(s).has('IFS')) return () => false;
  const sueltos = new Set(Array.from(s.matchAll(/(?<![A-Za-z0-9_$./-]|\$\{|\bfor[ \t]{1,20})[A-Za-z_][A-Za-z0-9_]*/g), (m) => m[0]));
  for (const m of s.matchAll(/(?<![A-Za-z0-9_])-[A-Za-z][A-Za-z0-9_]*/g)) {
    for (let k = 1; k < Math.min(m[0].length, 12); k++) if ('vpusAcaH'.includes(m[0][k])) sueltos.add(m[0].slice(k + 1));
  }
  return (nombre) => ![sueltos, DEL_SHELL, LOS_PONE_EL_SHELL, ESPECIALES_DE_ZSH, CAMBIAN_SOLAS].some((x) => x.has(nombre));
}

function asignacionesDelTexto(cmd) {
  const h = analizarHeredocs(cmd);
  const s = h.texto;
  const out = [];
  // Un comando que no se lee del todo o que define una función: ninguna de sus asignaciones es segura (y expandirRuta
  // ni siquiera mira el ambiente: una función puede cambiar la variable cuando se la llama).
  const leidas = new Map();
  // (sin cierre también: un heredoc abierto deja el resto del comando en blanco, T-1397)
  let todasInciertas = noSeLee(s, h.sinCierre || h.cuerpoAsigna, leidas);
  let i = 0;
  let subshell = 0;          // ( … ) que no es $( … )
  let bloque = 0;            // if/for/while/until/case … fi/done/esac
  let trasIncierto = false;  // la sentencia arranca después de ||, &&, | o & (puede no correr, o corre en un subshell)
  let trasY = false;         // la sentencia arranca justo después de un `&&`
  let continua = false;      // después de `&&`, `||` o `|` la lista sigue en el renglón siguiente
  // las asignaciones hechas después de un `&&`, que esperan el fin de su cadena: lo que sigue con `&&` (o en un caño de
  // esa cadena) corre sólo si la asignación corrió. La cadena se corta en `;`, un salto de línea, `||` o `&`
  let enCadena = [];
  const cortarCadena = (fin) => { for (const a of enCadena) a.cadenaY = fin; enCadena = []; };
  let inicio = true;         // estamos al principio de una sentencia
  let rara = false;          // la sentencia arranca con un prefijo de zsh (`-`, `repeat N`, `noglob`): asigna en «no sé»
  const abiertos = [];       // dónde empieza cada bucle todavía sin su `done`
  const bucles = [];         // los bucles, [palabra, done]: una vuelta corre otra vez lo que está antes en el texto
  // dónde arranca cada bucle: su palabra al principio de una sentencia (también después de `do`, `then`, `time`, `!`). La
  // condición de un `while`/`until` vuelve a correr después del cuerpo: el bucle la incluye. Sin palabra a la vista, desde
  // el principio del comando (marca de más, nunca de menos)
  const palabrasDeBucle = [...sinSubcomandos(fueraDeComillas(s)).matchAll(/(?:^|[;&|(\n{!]|\b(?:do|then|else|elif|time)[ \t])[ \t]*(while|until|for|select)(?![\w.\/-])/g)]
    .map((m) => m.index + m[0].length - m[1].length);
  // la última palabra antes de `pos`, por búsqueda binaria (la lista sale ordenada): recorrerla entera en cada `do` crecía
  // con el cuadrado de la cantidad de bucles
  const inicioDelBucle = (pos) => {
    let lo = 0;
    let hi = palabrasDeBucle.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (palabrasDeBucle[m] < pos) lo = m + 1; else hi = m; }
    return lo ? palabrasDeBucle[lo - 1] : 0;
  };
  const n = s.length;
  const esSeparador = (c) => c === ';' || c === '&' || c === '|' || c === '\n';
  while (i < n) {
    const c = s[i];
    if (inicio) {
      if (c === ' ' || c === '\t') { i++; continue; }
      // un salto de línea justo después de `&&`, `||` o `|` no corta la lista: la sentencia sigue abajo
      if (c === '\n' && continua) { i++; continue; }
      continua = false;
      if (c === '(') { subshell++; i++; continue; }
      if (c === '{') { i++; continue; }
      if (c === '!') { i++; continue; }   // `! D=x` niega el resultado; la asignación queda puesta igual
      // el `-` de zsh delante de un comando (`- export D=…`): lo que sigue se lee, pero sus asignaciones quedan en «no sé»
      if (c === '-' && /[ \t]/.test(s[i + 1] || '')) { i++; rara = true; continue; }
      // palabra de bloque o `export`
      const palabra = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i, i + 64));
      if (palabra && !/^=/.test(s.slice(i + palabra[0].length, i + palabra[0].length + 1))) {
        const w = palabra[0];
        if (BLOQUE_ABRE.has(w)) bloque++;
        if (BLOQUE_CIERRA.has(w)) bloque = Math.max(0, bloque - 1);
        if (w === 'do') abiertos.push(inicioDelBucle(i));
        if (w === 'done' && abiertos.length) bucles.push([abiertos.pop(), i]);
        // un `do`/`then`/`else`/`elif` cuyo `for`/`while`/`if` no se contó (`time for x in a; do D=…; done`): lo que sigue
        // está adentro de un bloque igual
        if ((w === 'then' || w === 'else' || w === 'elif' || w === 'do') && bloque === 0) bloque = 1;
        // también `while`/`until`/`if`/`time`: lo que sigue puede ser una asignación (`while D=src; false; do …`), que en un
        // bloque queda en «no sé»
        if (['then', 'else', 'elif', 'do', 'export', 'while', 'until', 'if', 'time'].includes(w)) { i += w.length; continue; }
        // los prefijos de zsh: `repeat N` corre lo que sigue N veces (o ninguna), y `noglob`/`nocorrect` cambian cómo se
        // lee. Lo que asignan detrás (`repeat 1 D=/etc`) queda en «no sé» (T-1538)
        if (w === 'repeat') {
          const blancos = /^repeat[ \t]*/.exec(s.slice(i, i + 256))[0].length;
          const fin = finDePalabra(s, i + blancos);
          // una cuenta que no cierra (`repeat $((1`): no se sabe dónde sigue la sentencia
          if (fin < 0) todasInciertas = true;
          i = fin < 0 ? i + blancos : fin;
          rara = true;
          continue;
        }
        if (w === 'noglob' || w === 'nocorrect') { i += w.length; rara = true; continue; }
      }
      // un grupo de asignaciones al principio: A=1 B=2 [cmd]
      const grupo = [];
      let j = i;
      for (;;) {
        // una redirección delante o en medio de las asignaciones (`>s E=/etc`, `F=1 2>&1 E=/etc`) no las corta: bash
        // asigna igual, y zsh no si la redirección falla. Quedan en «no sé» (T-1538)
        const red = redireccionEn(s, j);
        // un destino que no cierra (`>$(x`): no se sabe dónde siguen las asignaciones
        if (red === SIN_CIERRE) { todasInciertas = true; break; }
        if (red > j) {
          j = red;
          rara = true;
          while (j < n && (s[j] === ' ' || s[j] === '\t')) j++;
          continue;
        }
        // con subíndice (`D[0]=…`, `D[0 ]=…`, `D[a[0]]=…`, con un salto o de cualquier largo adentro) también asigna: en
        // bash, `D[0]` es `$D`. El subíndice no se lee: una sentencia que empieza con `NOMBRE[` deja la variable en «no
        // sé», asigne o no, y lo que sigue se lee como comando
        const conCorchete = /^([A-Za-z_][A-Za-z0-9_]*)\[/.exec(s.slice(j, j + 256));
        if (conCorchete) { grupo.push({ nombre: conCorchete[1], valor: '', pos: j, incierta: true }); break; }
        const m = /^([A-Za-z_][A-Za-z0-9_]*)(\+?)=/.exec(s.slice(j, j + 256));
        if (!m) break;
        let k = j + m[0].length;
        let q = null;
        let prof = 0;
        for (; k < n; k++) {
          const ch = s[k];
          if (q) { if (ch === q) q = null; continue; }
          // lo escapado (`\(`, `\;`) es texto: ni abre ni corta. Un blanco escapado sigue cortando: ese valor no se lee
          if (ch === '\\' && !/\s/.test(s[k + 1] || '')) { k++; continue; }
          if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
          if (ch === '$' && s[k + 1] === '(') { prof++; k++; continue; }
          if (ch === '(' && prof > 0) { prof++; continue; }   // el segundo paréntesis de `$((`
          if (ch === ')' && prof > 0) { prof--; continue; }
          if (prof === 0 && /[\s;&|)]/.test(ch)) break;
        }
        grupo.push({ nombre: m[1], valor: s.slice(j + m[0].length, k), pos: j, ...(m[2] ? { incierta: true } : {}) });
        j = k;
        while (j < n && (s[j] === ' ' || s[j] === '\t')) j++;
      }
      inicio = false;
      const prefijoRaro = rara;
      rara = false;
      if (grupo.length) {
        // ¿sigue un comando en la misma sentencia? entonces era un prefijo: vale sólo para ese comando
        const prefijo = j < n && !esSeparador(s[j]) && s[j] !== ')';
        // ¿termina en `&` (segundo plano) o en `|` (caño)? las dos corren en un subshell
        const enSubshell = (s[j] === '&' && s[j + 1] !== '&') || (s[j] === '|' && s[j + 1] !== '|');
        const cierta = !todasInciertas && !prefijo && !enSubshell && subshell === 0 && bloque === 0 && !trasIncierto && !prefijoRaro;
        // `x && D=… && cat > $D/f`: la escritura corre sólo si la asignación corrió, así que en su cadena vale. Más allá
        // de la cadena vale también (es el mismo shell), pero como condicional: si no corrió, la variable queda vacía
        const deCadena = !cierta && trasY && !todasInciertas && !prefijo && !enSubshell && subshell === 0 && bloque === 0 && !prefijoRaro;
        for (const { incierta, ...a } of grupo) {
          const x = { ...a, cierta: cierta && !incierta, ...(deCadena && !incierta ? { condicional: true } : {}) };
          out.push(x);
          if (deCadena && !incierta) enCadena.push(x);
        }
        i = j;
        continue;
      }
      continue;
    }
    // dentro de una sentencia: comillas, subshells y separadores
    if (c === "'" || c === '"' || c === '`') {
      const fin = s.indexOf(c, i + 1);
      i = fin < 0 ? n : fin + 1;
      continue;
    }
    if (c === '$' && s[i + 1] === '(') {
      let prof = 1;
      let k = i + 2;
      for (; k < n && prof > 0; k++) { if (s[k] === '(') prof++; else if (s[k] === ')') prof--; }
      i = k;
      continue;
    }
    // cerrar un subshell corta la cadena: lo de adentro no vale afuera
    if (c === ')') { cortarCadena(i); subshell = Math.max(0, subshell - 1); i++; continue; }
    if (c === '&' && s[i + 1] === '&') { trasIncierto = true; trasY = true; continua = true; inicio = true; i += 2; continue; }
    if (c === '|' && s[i + 1] === '|') { cortarCadena(i); trasIncierto = true; trasY = false; continua = true; inicio = true; i += 2; continue; }
    // un caño sigue la cadena (`a && D=x && b | tee $D/f`: el caño corre sólo si la cadena llegó); el segundo plano no
    if (c === '|') { trasIncierto = true; trasY = false; continua = true; inicio = true; i++; continue; }
    if (c === '&') { cortarCadena(i); trasIncierto = true; trasY = false; inicio = true; i++; continue; }
    if (esSeparador(c)) { cortarCadena(i); trasIncierto = false; trasY = false; inicio = true; i++; continue; }   // `;` o salto de línea
    if (c === '(') { subshell++; i++; continue; }
    i++;
  }
  cortarCadena(n);
  // la variable de cada `for NOMBRE`, esté o no al principio de una sentencia (`time for D in …` también asigna): desde
  // ahí vale lo que dejó la última vuelta, que este lector no sabe. Contar de más sólo deja más cosas en «no sé»
  let confiable = null;   // la pregunta de `listasConfiables`, armada con la primera lista literal
  for (const m of fueraDeComillas(s).matchAll(/(^|[\s;&|(])for[ \t]+([A-Za-z_][A-Za-z0-9_]*)/g)) {
    const desde = m.index + m[0].length;
    let lista = todasInciertas ? null : LISTA_LITERAL.exec(s.slice(desde, desde + LARGO_DE_LISTA));
    if (lista && !confiable) confiable = listasConfiables(s);
    if (lista && !confiable(m[2])) lista = null;
    out.push({ nombre: m[2], valor: '', pos: m.index + m[1].length, cierta: false, ...(lista ? { valores: [...new Set(lista[1].trim().split(/[ \t]+/))] } : {}) });
  }
  // en orden de posición: quien busca el valor toma la última asignación antes del destino
  out.sort((a, b) => a.pos - b.pos);
  // los valores de la lista valen sólo adentro del cuerpo: sin un bucle que empiece justo en ese `for` y cierre, no valen
  const cierres = new Map(bucles);
  for (const a of out.filter((x) => x.valores)) {
    if (cierres.has(a.pos)) a.hasta = cierres.get(a.pos); else delete a.valores;
  }
  // un `do` sin su `done` (el comando se cortó, o el lector no lo vio): el cuerpo llega hasta el final
  for (const ini of abiertos) bucles.push([ini, n]);
  out.bucles = bucles;
  return todasInciertas ? out : conCuentasLeidas(out, leidas, s);
}

/**
 * Expande el texto `t` con lo que valían las variables en `pos` del comando.
 * @returns {{ valor: string|null, sinResolver: string[] }} `valor` null si algo no se pudo saber.
 */
// Tope de variables encadenadas (`A2=$A1; A1=$A0; …`): más allá, «no sé». Sin tope, una cadena larga desbordaría la pila,
// el hook tiraría y el freno quedaría apagado.
const MAX_PROFUNDIDAD = 32;
// Variables que mantiene el shell de la sesión (cambian con cada `cd` o cada vez que se leen): el ambiente del proceso
// del freno no las sabe (`cat > $PWD/src/x.cs` se resolvería contra la carpeta del hook).
// Las que el shell pone solo después de otro comando: `$_` (el último argumento del anterior), y las de `=~` en bash y zsh
// (y las que recalcula en cada lectura sin aceptar otro valor: `EPOCHREALTIME` vale un número con decimales aunque se le
// asigne un entero, y la cuenta que lo lee falla)
const LOS_PONE_EL_SHELL = new Set(['_', 'BASH_REMATCH', 'match', 'MATCH', 'mbegin', 'mend', 'MBEGIN', 'MEND', 'BASH_COMMAND', 'BASH_ARGV', 'BASH_ARGC',
  'EPOCHREALTIME', 'EPOCHSECONDS', 'SRANDOM', 'HISTCMD', 'GROUPS', 'FUNCNAME', 'BASH_LINENO', 'BASH_SOURCE', 'BASH_SUBSHELL', 'BASH_ARGV0']);
const DEL_SHELL = new Set(['PWD', 'OLDPWD', 'RANDOM', 'SECONDS', 'LINENO', 'PPID', 'BASHPID', 'DIRSTACK', 'PIPESTATUS', 'REPLY', 'OPTARG', 'OPTIND']);

/**
 * ¿La comilla doble de la posición `pos` abre unas comillas del shell? Se lee lo anterior con sus comillas, sus escapes,
 * sus comentarios y sus `$(…)` (también adentro de comillas dobles: `"$(cat > "$X/m.js")"`). El texto llega con los
 * cuerpos de los heredocs en blanco. Lo que este lector no sigue (`$'…'`, comillas adentro de comillas invertidas, un
 * `case` cuyo `)` no cierra nada, un comentario sin fin) responde que no: quien pregunta lee como si no supiera.
 */
function abreComillasDobles(s, pos) {
  const texto = String(s || '');
  if (pos < 0 || pos >= texto.length || texto[pos] !== '"') return false;
  // el contexto de cada nivel: '' afuera, '(' adentro de un `$(…)` o un paréntesis suyo, y cada comilla
  const pila = [''];
  for (let i = 0; i < pos; i++) {
    const ctx = pila[pila.length - 1];
    const c = texto[i];
    if (ctx === "'") { if (c === "'") pila.pop(); continue; }
    if (c === '\\') { i++; if (i >= pos) return false; continue; }
    if (ctx === '`') { if (c === '`') pila.pop(); else if (c === '"' || c === "'") return false; continue; }
    if (ctx === '"') {
      if (c === '"') pila.pop();
      else if (c === '$' && texto[i + 1] === '(') { pila.push('('); i++; }
      else if (c === '`') pila.push('`');
      continue;
    }
    // afuera, o adentro de un `$(…)`; un `case` como orden (su `)` no cierra nada) no se sigue
    if (c === 'c' && texto.startsWith('case', i) && (i === 0 || /[\s;&|()]/.test(texto[i - 1])) && /\s/.test(texto[i + 4] || '')) return false;
    if (c === '#' && (i === 0 || /[\s;&|()]/.test(texto[i - 1]))) {
      const fin = texto.indexOf('\n', i);
      if (fin < 0 || fin >= pos) return false;
      i = fin;
      continue;
    }
    if (c === '$' && texto[i + 1] === "'") return false;
    if (c === '$' && texto[i + 1] === '(') { pila.push('('); i++; continue; }
    if (ctx === '(' && c === '(') { pila.push('('); continue; }
    if (ctx === '(' && c === ')') { pila.pop(); continue; }
    if (c === "'" || c === '"' || c === '`') pila.push(c);
  }
  const fin = pila[pila.length - 1];
  return fin === '' || fin === '(';
}

// una carpeta absoluta para mktemp, con `/`: en Windows también la que trae unidad (`C:\Temp`, `C:/Temp`; `C:Temp` es
// relativa a la carpeta de esa unidad). null si es relativa
const absolutaConBarras = (v) => {
  if (v.startsWith('/')) return v;
  return process.platform === 'win32' && /^[A-Za-z]:[\\/]/.test(v) ? slashPath(v) : null;
};

// un `$(mktemp … "$BASE/x.XXXX")` cuyo molde trae variables, con o sin comillas: [1] la comilla de afuera, [2] las
// opciones, [3] o [4] el molde
const MKTEMP_CON_VARIABLES = /^("?)\$\([ \t]*mktemp((?:[ \t]+-[dqu]+)*)[ \t]+(?:"([^"`\\()]*\$[^"`\\()]*)"|([^\s"'`\\()|;&<>]*\$[^\s"'`\\()|;&<>]*))[ \t]*\)\1$/;

/**
 * La carpeta que crea un `$(mktemp …)` asignado a una variable, con sus `X` sin reemplazar (`/tmp/probe.XXXXXX`), o
 * null si no se sabe. Lo que importa es DÓNDE queda: la cantidad de carpetas es la misma que la del molde, así que un
 * `..` después se resuelve igual. Se lee sólo la forma sencilla: `-d`, `-q`, `-u`, `-t <prefijo>`, `-p <carpeta
 * absoluta>` y un molde. Sin molde, o con `-t`, va a `$TMPDIR` (o `/tmp`); si el mismo comando asigna `TMPDIR` o `PATH`,
 * o el `TMPDIR` del ambiente es relativo, no se sabe. Un molde relativo queda relativo: cae en la carpeta del comando,
 * como lo deja el shell.
 */
function carpetaDeMktemp(crudo, pos, ctx, env) {
  // entre comillas dobles el shell corre el `$(…)` igual; entre simples es texto (no llega acá: no coincide la forma)
  let t = String(crudo).trim();
  // con `porVuelta`, el molde con variables se expande como en ese punto; tiene que quedar una palabra literal
  const conVariables = ctx.porVuelta ? MKTEMP_CON_VARIABLES.exec(t) : null;
  if (conVariables) {
    const molde = expandirEn(conVariables[3] || conVariables[4], pos, ctx, env, ctx.home, 1).valor;
    if (molde === null || !/^[A-Za-z0-9_./+@%:,-]+$/.test(molde)) return null;
    ctx.usos.molde = true;
    t = `$(mktemp${conVariables[2]} ${molde})`;
  }
  const m = /^\$\(\s*mktemp((?:\s+[A-Za-z0-9_./+@%:,-]+)*)\s*\)$/.exec(/^"[^"]*"$/.test(t) ? t.slice(1, -1) : t);
  if (!m) return null;
  // un `PATH` asignado antes en el comando puede hacer de `mktemp` otro programa: no se sabe qué devuelve
  if (ctx.deNombre('PATH').some((x) => x.pos < pos)) return null;
  const w = m[1].trim() ? m[1].trim().split(/\s+/) : [];
  let molde = null;
  let prefijo = null;
  let carpeta = null;
  for (let i = 0; i < w.length; i++) {
    const p = w[i];
    if (p === '-d' || p === '-q' || p === '-u') continue;
    if (p === '-t' || p === '-p') {
      const v = w[i + 1];
      if (!v || v.startsWith('-')) return null;
      if (p === '-t') prefijo = v; else { carpeta = absolutaConBarras(v); if (!carpeta) return null; }
      i++;
      continue;
    }
    if (p.startsWith('-') || molde !== null) return null;
    molde = p;
  }
  const tmpdir = () => {
    if (ctx.deNombre('TMPDIR').some((x) => x.pos < pos)) return null;
    const v = Object.prototype.hasOwnProperty.call(env, 'TMPDIR') ? String(env.TMPDIR || '') : '';
    // un TMPDIR relativo mktemp lo usa relativo (cae en la carpeta del comando): no se sabe
    const abs = v ? absolutaConBarras(v) : '/tmp';
    return abs && abs.replace(/\/+$/, '') || null;
  };
  if (carpeta) return `${carpeta.replace(/\/+$/, '')}/${molde && !molde.includes('/') ? molde : 'tmp.XXXXXXXXXX'}`;
  if (prefijo !== null) { const b = tmpdir(); return b && !prefijo.includes('/') ? `${b}/${prefijo}.XXXXXXXX` : null; }
  if (molde !== null) return molde;
  const b = tmpdir();
  return b ? `${b}/tmp.XXXXXXXXXX` : null;
}

function expandirEn(t, pos, ctx, env, home, prof = 0, alternativas = false) {
  // una `${` sin cerrar, o sin un nombre adentro (`${}`, `${ x}`), es «bad substitution» para bash: corta la línea y deja
  // el valor anterior. «No sé». Mirarlo antes mantiene lineal lo que sigue (cada `${` sin cierre se buscaría hasta el final)
  const texto = String(t);
  if (texto.lastIndexOf('${') > texto.lastIndexOf('}') || /\$\{(?![A-Za-z_0-9@*#?$!-])/.test(texto)) return { valor: null, sinResolver: ['${…}'] };
  // `$(…)`, comillas invertidas, el tope de profundidad, y las variables posicionales o especiales (`$1`, `${1}`, `$@`,
  // `$$`, `$?`…): «no sé»
  // todas, no sólo la primera: quien llama deja pasar una ruta cuyo único «no sé» es un `$$` (no trae barras), y una
  // variable al lado (`$D/x$$`) tiene que quedar a la vista
  const especiales = [...String(t).matchAll(/\$(\{)?([0-9@*#?$!-])/g)].map((m) => {
    if (!m[1]) return `$${m[2]}`;
    const fin = String(t).indexOf('}', m.index);
    const cuerpo = String(t).slice(m.index + 2, fin < 0 ? undefined : fin);
    return cuerpo === m[2] ? `$${m[2]}` : `\${${cuerpo}}`;
  });
  if (/\$\(|`/.test(t) || prof > MAX_PROFUNDIDAD) {
    const nombres = [...String(t).matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].map((x) => x[1]);
    return { valor: null, sinResolver: nombres.length ? nombres : ['$(…)'] };
  }
  const sinResolver = [];
  // si alguna variable de la ruta vale una carpeta de `mktemp` (directa o a través de otra asignación)
  let temporal = false;
  // las variables de una asignación condicional que puede no haber corrido: sin ella quedan vacías
  const vacias = new Set();
  const valorDe = (nombre) => {
    let a = null;
    // adentro de un bucle, una asignación que viene DESPUÉS en el mismo cuerpo vale desde la segunda vuelta
    // (`D=docs; for i in 1 2; do cp a $D/x; D=../src; done`): «no sé»
    const suyas = ctx.deNombre(nombre);
    const enBucle = (ctx.bucles || []).filter(([ini, fin]) => pos > ini && pos < fin);
    if (enBucle.some(([ini, fin]) => suyas.some((x) => x.pos > pos && x.pos < fin && x.pos > ini))) return NO_SE;
    a = ctx.ultimaAntes(suyas, pos);
    if (a && ctx.porVuelta && a.valores && pos < a.hasta) {
      if (ctx.porVuelta.has(a)) return ctx.porVuelta.get(a);
      ctx.faltan.add(a);
      return NO_SE;
    }
    if (a) {
      // una asignación que puede no haber corrido: «no sé». Salvo la de una cadena `&&` en el nivel de arriba: en su
      // cadena vale, y después también, como condicional (si no corrió, la variable queda vacía). Si antes tenía otro
      // valor (otra asignación o el ambiente), después de la cadena no se sabe cuál de los dos quedó
      const enSuCadena = Number.isFinite(a.cadenaY) && pos > a.pos && pos < a.cadenaY;
      if (!(ctx.posibles || a.cierta) && !enSuCadena) {
        // sólo quien juzga también la otra rama (destinosResueltos, con `alternativas`) lo toma como condicional
        if (!a.condicional || !alternativas) return NO_SE;
        // una que el shell define solo (SECONDS, RANDOM…) tampoco queda vacía si la asignación no corrió
        const previa = DEL_SHELL.has(nombre) || suyas.some((x) => x.pos < a.pos) || Object.prototype.hasOwnProperty.call(env, nombre);
        if (previa) return NO_SE;
        vacias.add(nombre);
      }
      let hecho = ctx.memo.get(a);
      if (hecho === undefined) {
        const crudo = String(a.valor);
        // `D=$(mktemp -d …)`: una carpeta temporal, que se sabe dónde queda aunque no su nombre
        const temporal = carpetaDeMktemp(crudo, a.pos, ctx, env);
        if (temporal !== null) hecho = { resuelto: temporal, temporal: true };
        else {
          // entre comillas simples el shell no expande nada; si trae un `$`, la ruta final tendría un `$` de verdad y
          // otra pieza (resolveTarget) lo expandiría: sinEscapesDelShell da «no sé»
          const literal = sinEscapesDelShell(crudo);
          const r = literal === null ? { valor: null } : expandirEn(literal, a.pos, ctx, env, home, prof + 1);
          hecho = { resuelto: r.valor === null ? NO_SE : r.valor, temporal: !!r.temporal };
        }
        ctx.memo.set(a, hecho);
      }
      if (hecho.temporal && hecho.resuelto !== NO_SE) temporal = true;
      return hecho.resuelto;
    }
    if (nombre === 'HOME') return home;
    if (DEL_SHELL.has(nombre)) return NO_SE;   // las mantiene el shell, no el ambiente del freno
    return Object.prototype.hasOwnProperty.call(env, nombre) ? env[nombre] : NO_SE;
  };
  const vistos = new Map();
  const valor = String(t).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)([^}]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, llave, operador, suelta, donde) => {
    const nombre = llave || suelta;
    // ${VAR:-x}, ${VAR%…}: no se interpreta, y se informa con su texto (`${RANDOM:+..}` puede traer barras)
    if (llave && operador) { sinResolver.push(m); return m; }
    // `$f[1,8]` y `$f:h` cortan el valor en zsh: con `porVuelta`, «no sé»
    const v = ctx.porVuelta && suelta && /[[:]/.test(texto[donde + m.length] || '') ? NO_SE : valorDe(nombre);
    if (v === NO_SE) { sinResolver.push(nombre); return m; }
    vistos.set(nombre, v);
    return v;
  });
  sinResolver.unshift(...especiales);
  // con una variable que pudo quedar vacía, la otra rama: la misma ruta con esa variable vacía. Quien juzga mira las dos
  const otra = !sinResolver.length && vacias.size
    ? String(t).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, llave, suelta) => (vacias.has(llave || suelta) ? '' : vistos.get(llave || suelta)))
    : null;
  // con algo sin resolver, la ruta con lo que sí se sabe (`$S/c$n.txt` con S=/tmp/x da `/tmp/x/c$n.txt`), y con una
  // variable que pudo quedar vacía, también esa rama: quien sabe por dónde empieza la ruta no la pega a otra carpeta
  const parcial = sinResolver.length && !especiales.length && !temporal ? {
    parcial: valor,
    ...(vacias.size ? { parcialVacia: String(t).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, llave, suelta) => (vacias.has(llave || suelta) ? '' : vistos.has(llave || suelta) ? vistos.get(llave || suelta) : m)) } : {}),
  } : {};
  return { valor: sinResolver.length ? null : valor, sinResolver, ...parcial, ...(temporal && !sinResolver.length ? { temporal } : {}), ...(otra !== null && otra !== valor ? { alternativa: otra } : {}) };
}

/**
 * La ruta `raw`, que aparece en `cmd`, con sus variables expandidas como en ese punto del comando.
 * @param {object} [opts] env (default process.env) · home (default os.homedir()) · posibles (las asignaciones que
 *   pueden no haber quedado puestas cuentan como puestas) · alternativas (una asignación de una cadena `&&` vale también
 *   después de la cadena, y la ruta con esa variable vacía vuelve en `alternativas`: quien llama juzga las dos)
 *   · parcial (con algo sin resolver, `parcial` es la ruta con lo que sí se sabe expandido, y `parcialVacia` la misma con
 *   la variable de una asignación condicional vacía; sólo si en todos los lugares del destino da lo mismo)
 *   · porVuelta (lee la lista literal de un `for`: una ruta por vuelta, la primera en `valor` y las demás en
 *   `alternativas`; y el molde de `mktemp` con variables. Vuelve con `vuelta: true`. Sólo para quien juzga todas las rutas)
 * @returns {{ valor: string, sinResolver: string[], temporal?: true }} `valor` es la ruta expandida, o `raw` tal cual si
 *   algo no se supo. `temporal` dice que pasa por una carpeta de `mktemp`: su nombre lleva las `X` del molde, no es el
 *   nombre real.
 */
function expandirRuta(cmd, raw, opts = {}) {
  const r = expandirRutaPropia(cmd, raw, opts);
  if (lecturaDoble) lecturaDoble.alExpandir(cmd, raw, opts, r);
  return r;
}

function expandirRutaPropia(cmd, raw, opts) {
  if (!/[$`]/.test(String(raw))) return { valor: raw, sinResolver: [] };
  // Nunca tira: un error acá apagaría el freno (el hook falla abierto). Ante un error, «no sé», que frena avisando.
  const todas = () => {
    const nombres = [...new Set([...String(raw).matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].map((x) => x[1]))];
    return { valor: raw, sinResolver: nombres.length ? nombres : ['$(…)'] };
  };
  try {
    const lectura = lecturaDe(cmd);
    if (lectura.sinLeer) return todas();
    const { h } = lectura;
    const r = expandirRutaSinRed(cmd, lectura, raw, opts);
    // un destino escrito entre comillas simples (a nivel del shell) es literal: no se expande nada
    if ((!r.sinResolver.length || r.parcial !== undefined) && posicionesEn(lectura, raw).some((p) => p < h.texto.length && comillasDe(lectura)[p] === SIMPLE)) return todas();
    return r;
  } catch { return todas(); }
}

// Los heredocs del comando y si se lee, del último comando pedido: las dos dependen sólo del texto. Un guion de shell
// que se lee entero pide una ruta por cada destino, siempre con el mismo texto: sin esto, uno de 170 KB se recorre mil
// veces por comando
let ultimaLectura = null;
function lecturaDe(cmd) {
  if (ultimaLectura && ultimaLectura.cmd === cmd) return ultimaLectura;
  const h = analizarHeredocs(cmd);
  const leidas = new Map();
  // una cuenta que asigna y no se lee del todo (`conCuentasLeidas`): el comando no se lee, como cualquier otra forma
  const sinLeer = noSeLee(h.texto, h.sinCierre || h.cuerpoAsigna, leidas) || (leidas.size > 0 && asignaciones(cmd).noSe === true);
  ultimaLectura = { cmd, h, sinLeer };
  return ultimaLectura;
}

// Qué posiciones del texto sin cuerpos de heredoc caen adentro de unas comillas simples del shell (adentro de "…" o de
// `…`, una ' es literal), leídas una vez por comando: preguntarlo por cada destino desde el principio crecía con el
// cuadrado del largo (T-1450)
const SIMPLE = 1;
function comillasDe(lectura) {
  if (!lectura.comillas) {
    const s = lectura.h.texto;
    const out = new Uint8Array(s.length + 1);
    let q = null;
    for (let i = 0; i < s.length; i++) {
      if (q === "'") out[i] = SIMPLE;
      const c = s[i];
      if (q) { if (c === q) q = null; continue; }
      if (c === "'" || c === '"' || c === '`') q = c;
    }
    if (q === "'") out[s.length] = SIMPLE;
    lectura.comillas = out;
  }
  return lectura.comillas;
}

// Dónde aparece `raw` en el texto sin cuerpos de heredoc (todas, también las que se pisan, en orden), recordado por
// comando: expandirRuta lo pregunta dos veces por destino. En un texto largo no se recorre entero por cada destino (con un
// destino por renglón crecía con el cuadrado del largo, T-1450): un índice de los pedazos de cuatro letras, armado una vez,
// da los lugares candidatos del pedazo más raro del destino, y cada uno se confirma comparando el texto
const GRAMA = 4;
const CUBETAS = 1 << 16;
const LARGO_CON_INDICE = 8192;
const gramaEn = (s, i) => (((((s.charCodeAt(i) * 31 + s.charCodeAt(i + 1)) * 31 + s.charCodeAt(i + 2)) * 31 + s.charCodeAt(i + 3)) >>> 0) & (CUBETAS - 1));
function indiceDeGramas(s) {
  const n = s.length - GRAMA + 1;
  const inicio = new Int32Array(CUBETAS + 1);
  for (let i = 0; i < n; i++) inicio[gramaEn(s, i) + 1]++;
  for (let b = 0; b < CUBETAS; b++) inicio[b + 1] += inicio[b];
  const cursor = inicio.slice(0, CUBETAS);
  const lugares = new Int32Array(n);
  for (let i = 0; i < n; i++) lugares[cursor[gramaEn(s, i)]++] = i;
  return { inicio, lugares };
}
function posicionesEn(lectura, raw) {
  if (!lectura.posiciones) lectura.posiciones = new Map();
  if (lectura.posiciones.has(raw)) return lectura.posiciones.get(raw);
  const s = lectura.h.texto;
  const out = [];
  if (s.length < LARGO_CON_INDICE || raw.length < GRAMA) {
    for (let p = s.indexOf(raw); p >= 0; p = s.indexOf(raw, p + 1)) out.push(p);
  } else {
    if (!lectura.gramas) lectura.gramas = indiceDeGramas(s);
    const { inicio, lugares } = lectura.gramas;
    let corrida = 0;
    let desde = 0;
    let hasta = Infinity;
    for (let j = 0; j + GRAMA <= raw.length; j++) {
      const b = gramaEn(raw, j);
      if (inicio[b + 1] - inicio[b] < hasta - desde) { corrida = j; desde = inicio[b]; hasta = inicio[b + 1]; }
    }
    for (let k = desde; k < hasta; k++) { const p = lugares[k] - corrida; if (p >= 0 && s.startsWith(raw, p)) out.push(p); }
  }
  lectura.posiciones.set(raw, out);
  return out;
}

/**
 * Lo que expandirEn necesita de las asignaciones del comando, sin copiarlas por cada destino (con un contador por renglón,
 * copiarlas y recorrerlas enteras por cada destino crecía con el cuadrado del largo, T-1450): la lista leída una vez, las
 * de cada nombre en su orden, y lo que se resuelve de cada una, recordado sólo en esta expansión (`memo`: depende del
 * ambiente y de la casa de quien pregunta). Con `posibles`, toda asignación cuenta como puesta.
 */
function contextoDe(cmd, posibles) {
  const leidas = asignacionesLeidas(cmd);
  if (!leidas.porNombre) {
    const porNombre = new Map();
    for (const a of leidas.out) {
      let l = porNombre.get(a.nombre);
      if (!l) { l = []; l.ordenada = true; porNombre.set(a.nombre, l); }
      if (l.length && l[l.length - 1].pos > a.pos) l.ordenada = false;
      l.push(a);
    }
    leidas.porNombre = porNombre;
  }
  const porNombre = leidas.porNombre;
  const ninguna = [];
  return {
    bucles: leidas.out.bucles,
    posibles,
    memo: new Map(),
    deNombre: (nombre) => porNombre.get(nombre) || ninguna,
    // la última de la lista (en su orden) que está antes de `pos`; en orden de posición, por bisección
    ultimaAntes: (lista, pos) => {
      if (!lista.ordenada) { let a = null; for (const x of lista) if (x.pos < pos) a = x; return a; }
      let lo = 0;
      let hi = lista.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (lista[m].pos < pos) lo = m + 1; else hi = m; }
      return lo ? lista[lo - 1] : null;
    },
  };
}

// más rutas que éstas para un destino, «no sé»: el freno juzga cada una, y con miles pasaría su plazo (el tope de un comando
// entero lo pone `destinosResueltos`)
const MAX_RUTAS_POR_VUELTA = 16;
/**
 * Las rutas de `raw` en las posiciones pedidas, una por cada vuelta de los `for` que la arman (con dos bucles, una por
 * combinación), o null si no usa ninguno (ni un molde de `mktemp` con variables), si alguna no se sabe o si son demasiadas:
 * entonces vale la lectura de siempre.
 */
function rutasPorVuelta(cmd, raw, posiciones, env, home) {
  const rutas = [];
  const usos = { bucle: false, molde: false };
  for (const p of posiciones) {
    // se arma con lo que se sabe; cada variable de bucle que falta multiplica las vueltas por sus valores
    let vueltas = [new Map()];
    for (;;) {
      const faltan = new Set();
      const hechas = vueltas.map((vuelta) => {
        const ctx = { ...contextoDe(cmd, false), porVuelta: vuelta, faltan, usos, home };
        return expandirEn(raw, p, ctx, env, home, 0, true);
      });
      if (!faltan.size) {
        if (hechas.some((r) => r.valor === null)) return null;
        rutas.push(...hechas);
        break;
      }
      usos.bucle = true;
      const [a] = faltan;
      if (vueltas.length * a.valores.length > MAX_RUTAS_POR_VUELTA) return null;
      vueltas = vueltas.flatMap((v) => a.valores.map((valor) => new Map([...v, [a, valor]])));
    }
    if (rutas.length > MAX_RUTAS_POR_VUELTA) return null;
  }
  if (!usos.bucle && !usos.molde) return null;
  const [valor, ...alternativas] = new Set(rutas.flatMap((r) => (r.alternativa === undefined ? [r.valor] : [r.valor, r.alternativa])));
  const temporal = rutas.every((r) => r.temporal && r.alternativa === undefined);
  return { valor, sinResolver: [], vuelta: true, ...(temporal ? { temporal } : {}), ...(alternativas.length ? { alternativas } : {}) };
}

function expandirRutaSinRed(cmd, lectura, raw, opts) {
  const env = opts.env || process.env;
  const home = opts.home || os.homedir();
  // con `posibles`, una asignación que puede no haber quedado puesta (`cd x && f=a.md`) cuenta como puesta: lo que
  // valdría si corrió. Sirve a un freno que suma destinos posibles, nunca a uno que deja pasar lo resuelto
  const ctx = contextoDe(cmd, opts.posibles === true);
  // Todos los lugares donde aparece el texto del destino (fuera de los cuerpos de heredoc: el comando con esos cuerpos en
  // blanco, leído una vez por comando); si no aparece, el final.
  const encontradas = posicionesEn(lectura, raw);
  const posiciones = encontradas.length ? encontradas : [lectura.h.texto.length];
  if (opts.porVuelta) {
    const rutas = rutasPorVuelta(cmd, raw, posiciones, env, home);
    if (rutas) return rutas;
  }
  const resultados = posiciones.map((p) => expandirEn(raw, p, ctx, env, home, 0, opts.alternativas === true));
  const nombres = [...String(raw).matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].map((x) => x[1]);
  const fallidos = resultados.filter((r) => r.valor === null);
  if (fallidos.length) {
    // lo que se sabe vale si en todos los lugares del destino es lo mismo y ninguno quedó resuelto entero
    const igual = (k) => resultados.every((r) => r.valor === null && r[k] === resultados[0][k]);
    const parcial = opts.parcial && typeof resultados[0].parcial === 'string' && igual('parcial') && igual('parcialVacia')
      ? { parcial: resultados[0].parcial, ...(typeof resultados[0].parcialVacia === 'string' ? { parcialVacia: resultados[0].parcialVacia } : {}) } : {};
    return { valor: raw, sinResolver: [...new Set(fallidos.flatMap((r) => r.sinResolver))], ...parcial };
  }
  // el mismo texto daría rutas distintas según dónde se lo mire: no se sabe cuál es la escritura
  if (new Set(resultados.map((r) => r.valor)).size > 1) return { valor: raw, sinResolver: [...new Set(nombres)] };
  const alternativas = [...new Set(resultados.map((r) => r.alternativa).filter((x) => typeof x === 'string'))];
  return { valor: resultados[0].valor, sinResolver: [], ...(resultados.some((r) => r.temporal) ? { temporal: true } : {}), ...(alternativas.length ? { alternativas } : {}) };
}

// Lo que `env` toma por asignación: toda palabra con un `=` antes del programa, también entre comillas o escapado
// (`BASH_FUNC_x%%=…`, `'A B=1'`, `A\ B=1`, `$'a\'b=1'`). Sólo mira adelante hasta el `=`, sin consumir nada: la palabra
// la come quien la usa. Cada pedazo se lee de una sola forma (un `$` suelto no va seguido de comilla), sin caminos que
// crezcan al doble con cada `$'…'` (T-1095)
const ASIGNACION_DE_ENV = String.raw`(?=(?:\$'(?:\\[^=]|[^'\\=])*'|'[^'=]*'|"(?:\\[^=]|[^"\\=])*"|\\[^=]|\$(?!')|[^\s'"\\=$])*(?:\\?=|\$'(?:\\[^=]|[^'\\=])*\\?=|'[^'=]*=|"(?:\\[^=]|[^"\\=])*\\?=))`;

// lo de adentro, para la lectura doble y su medición por línea de comandos
const _interno = {
  lecturaDoble: () => (lecturaDoble ? lecturaDoble.info() : { prendida: false, comparadas: { ruta: 0, alternativas: 0, posibles: 0, asignacion: 0 } }),
  analizarHeredocs, expandirEn, contextoDe, lecturaDe, posicionesEn, fueraDeComillas, sinComillasSimples, sinSubcomandos,
};

module.exports = { ASIGNACION_DE_ENV, asignaciones, expandirRuta, carpetaDeMktemp, sinCuerposDeHeredoc, abreComillasDobles, cadenaAnsiC, sinEscapesDelShell, sinComillasPegadas, activarLecturaDoble, _interno };
